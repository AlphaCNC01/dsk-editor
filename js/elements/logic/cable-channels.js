// ============================================================================
// Element: Cable channels (кабель-каналы). Optional, per-instance grooves
// milled from a hardcoded node on one embeddable element (wirelessCharger,
// usbCharger, usbHub, pult) to a target the user explicitly PICKS via that
// source's own `cableTarget` field — one of:
//   - 'none'                 no channel (default)
//   - 'tslot:<n>'            the n-th (0-based, counting only among
//     'tslot'-type topNotches instances, in list order) T-slot notch: the
//     channel enters through either end of its base arm (see
//     tSlotEntryPoints), whichever routes better
//   - 'smallPocket:<n>'      the n-th (0-based, in creation order) small
//     cablePocket instance
//   - 'bigPocket:<n>'        the n-th big cablePocket instance
// Any source can aim at any target. The channel's WIDTH is fixed per
// SOURCE element, not per target: the wireless charger and the end-mounted
// USB charger cut a 4x4mm channel (CABLE_CHANNEL_4), the USB-C hub (whose
// connector recess ends 5mm wide) and the pult a 5.5x5.5mm one
// (CABLE_CHANNEL_5_5) — see buildContours below. If the chosen target
// no longer exists (index out of range: pocket deleted, or its type
// changed), that channel is skipped rather than sent somewhere else.
//
// Every cableNode carries its own local exit direction (`dir`, one of the 4
// axis directions in that element's own local space — rotates/mirrors
// along with the element). A cable pocket is a square symmetric about its
// own origin and a channel may end anywhere on it, so its node is also
// tried turned by 90/180/270 degrees: the channel comes in from whichever
// side suits it best.
//
// All channels are laid out together by ChannelRouter
// (js/core/channel-router.js), around every other milled feature (anything
// on a layer that is cut from the underside or through: cutouts, pockets,
// mounting holes), clear of the tabletop's edge and of each other. This
// file only collects the sources, targets and obstacles.
//
// A source node may start deeper than the channel (`depth` +
// `depthAnchor` on its cableNode, read like a layer's machining depth: the
// USB-C hub's cable leaves its pocket at the pocket's floor). Then the
// channel also gets a CNC-only CABLE_CHANNEL_RAMP entry: from the node the
// floor rises evenly (RAMP_SLOPE, or the node's own `rampLength`) up to the
// channel's own depth; the G-code cuts it after the pocket it starts in
// (see rampMoves in js/export/gcode-toolpath.js).
//
// A channel may cross a groove whose layer allows it (Layers'
// channelCrossing: the light's groove). There the cable has to go under
// the profile, so the channel dips: where it is under the groove (plus
// half its width and DIP_MARGIN, so its whole width is), its floor is the
// groove's depth deeper than the channel's own; on each side the floor
// slopes down to that and back up over the groove's depth / DIP_SLOPE.
// Each dip is one CABLE_CHANNEL_DIP entry: the contour is the channel's
// stretch from the start of the slope down to the end of the slope up
// (drawn, so the dip shows on the drawing), `dip` carries the centerline
// and depths for the G-code (see dipMoves in js/export/gcode-toolpath.js).
// A slope that would run past the channel's end is cut short there (the
// end is in a pocket, deeper anyway). Dips whose slopes would meet are one.
//
// A cable that is too short is lengthened with extension cords, and their
// connectors are thicker than the channel: a source's cableNode may list
// where they fall, `connectors: { first, every, length }` (mm along the
// channel from the node: the first connector starts at `first`, the next
// ones `every` further, each `length` long — the USB-C hub's 300 mm cable
// and 900 mm extensions). Each one that starts before the channel's end
// gets a CABLE_CHANNEL_CONNECTOR pocket, CONNECTOR_POCKET long and wide,
// centred on the connector and straight (a connector does not bend): along
// the chord of its stretch of the channel, so on a bend the cable still
// enters it at both ends. Near the end it is moved back to end with the
// channel (past it the connector lies in the target). The router is told
// where these pockets fall (request.straight, see ChannelRouter) and keeps
// its bends out of them: a straight pocket on a bend leaves the cable
// entering it at an angle at both ends.
// ============================================================================
Elements.register((() => {
  // Resolves a source's own `cableTarget` string into the list of
  // world-space nodes ({x,y,dir}) the channel may end at. Empty if the
  // target doesn't exist (no such T-slot, or the pocket index is out of
  // range for the CURRENT project): the caller then skips the channel,
  // exactly like an unset/'none' target.
  function resolveCableTargets(cableTarget, p){
    if (!cableTarget || cableTarget === 'none') return [];
    // 'tslot:<n>' — the n-th T-slot notch (0-based, counting only among
    // topNotches entries of type 'tslot' — see allTSlotEntryPoints in
    // tabletop.js and its matching updateCableTargetOptions counter in
    // field-helpers.js): both of its entry points.
    const tSlotMatch = /^tslot:(\d+)$/.exec(cableTarget);
    if (tSlotMatch) {
      const tSlot = allTSlotEntryPoints(p)[parseInt(tSlotMatch[1], 10)];
      return tSlot ? [tSlot.left, tSlot.right] : [];
    }
    const pocketMatch = /^(small|big)Pocket:(\d+)$/.exec(cableTarget);
    if (pocketMatch) {
      const [, size, idxStr] = pocketMatch;
      const pocket = (p.cablePockets || []).filter(i => i.type === size)[parseInt(idxStr, 10)];
      const variant = pocket && Elements.def('cablePocket').variants[pocket.type];
      if (!variant || !variant.cableNode) return [];
      const n = variant.cableNode;
      // the node on each of the square's four sides
      return [[1, 0], [0, 1], [-1, 0], [0, -1]].map(([c, si]) => {
        const local = { x: n.x * c - n.y * si, y: n.x * si + n.y * c };
        const localDir = { x: n.dir.x * c - n.dir.y * si, y: n.dir.x * si + n.dir.y * c };
        const pt = embeddableLocalToWorld(local, pocket, p);
        return { x: pt.x, y: pt.y, dir: embeddableLocalDirToWorld(localDir, pocket, p) };
      });
    }
    return [];
  }

  // One routing request per source instance that has a target and per
  // node of its variant (`cableNode`, or `cableNodes` for a part with
  // several cables, each to the same target: the JetDesk pult): the node,
  // the candidate target nodes, and the channel's width/layer (fixed per
  // SOURCE element, see the top comment).
  // `key` (the instances' params key) tags the channel with the instance
  // it serves, like every other contour (see Elements).
  function collectRequests(key, sourceVariantsById, width, layer, p, requests){
    (p[key] || []).forEach((instance, index) => {
      if (!instance.cableTarget || instance.cableTarget === 'none') return;
      const variant = sourceVariantsById[instance.type] || sourceVariantsById.standard;
      const nodes = variant && (variant.cableNodes || (variant.cableNode ? [variant.cableNode] : []));
      if (!nodes || !nodes.length) return;
      const targets = resolveCableTargets(instance.cableTarget, p);
      if (!targets.length) return; // chosen target no longer exists — skip, don't fall back
      for (const node of nodes) {
        const n = pocketLocal(node, instance);
        const sourcePt = embeddableLocalToWorld(n, instance, p);
        const sourceDir = embeddableLocalDirToWorld(n.dir, instance, p);
        const startDepth = n.depth != null ? { depth: n.depth, depthAnchor: n.depthAnchor || 'bottom', rampLength: n.rampLength } : null;
        requests.push({ source: { x: sourcePt.x, y: sourcePt.y, dir: sourceDir }, targets, width, layer, owner: { key, index }, cableTarget: instance.cableTarget, startDepth, connectors: n.connectors || null, straight: connectorStretches(n.connectors) });
      }
    });
  }

  // The light's own channels, laid without a target to pick: from each
  // light (its profile's end nearer the pocket, at the groove's end) and
  // from each light button to the power supply pocket with the same
  // number, or the first one (js/elements/light-psu.js). The pocket takes
  // a channel in the middle of any of its sides. LED: 4 mm, RGB (4-5
  // wires): 5.5 mm. The button's channel starts deep (its cableNode) and
  // rises to its own depth; a button set into the underside turns its node
  // towards the pocket.
  function collectLightRequests(p, requests){
    const psus = p.lightPsus || [];
    if (!psus.length) return;
    const psuDef = Elements.def('lightPsu').variants;
    const psuOf = (i) => {
      const inst = psus[i] || psus[0];
      const variant = psuDef[inst.type] || psuDef.led;
      const pocket = variant.shapes.find(s => s.name === 'выборка');
      const node = (x, y, dx, dy) => {
        const pt = embeddableLocalToWorld({ x, y }, inst, p);
        return { x: pt.x, y: pt.y, dir: embeddableLocalDirToWorld({ x: dx, y: dy }, inst, p) };
      };
      const hw = pocket.w / 2, hh = pocket.h / 2;
      return {
        target: psus[i] ? `lightPsu:${i}` : 'lightPsu:0',
        center: embeddableLocalToWorld({ x: pocket.x, y: pocket.y }, inst, p),
        targets: [node(pocket.x + hw, pocket.y, 1, 0), node(pocket.x - hw, pocket.y, -1, 0),
          node(pocket.x, pocket.y + hh, 0, 1), node(pocket.x, pocket.y - hh, 0, -1)],
      };
    };
    (p.lights || []).forEach((inst, index) => {
      const psu = psuOf(index);
      const half = (inst.length || 0) / 2;
      const ends = [1, -1].map(sx => {
        const pt = embeddableLocalToWorld({ x: sx * half, y: 0 }, inst, p);
        return { x: pt.x, y: pt.y, dir: embeddableLocalDirToWorld({ x: sx, y: 0 }, inst, p) };
      });
      const dist = (q) => Math.hypot(q.x - psu.center.x, q.y - psu.center.y);
      const source = dist(ends[0]) <= dist(ends[1]) ? ends[0] : ends[1];
      const rgb = inst.type === 'rgb';
      requests.push({ source, targets: psu.targets, width: rgb ? 5.5 : 4, layer: rgb ? 'CABLE_CHANNEL_5_5' : 'CABLE_CHANNEL_4',
        owner: { key: 'lights', index }, cableTarget: psu.target, startDepth: null, connectors: null, ownCrossing: true });
    });
    const buttonDef = Elements.def('lightButton').variants;
    (p.lightButtons || []).forEach((inst, index) => {
      const variant = buttonDef[inst.type] || buttonDef.edge;
      const n = variant.cableNode;
      if (!n) return;
      const psu = psuOf(index);
      // the node as drawn, or (underside button) turned by 90/180/270 deg
      const turns = inst.type === 'bottom' ? [[1, 0], [0, 1], [-1, 0], [0, -1]] : [[1, 0]];
      const candidates = turns.map(([c, si]) => {
        const pt = embeddableLocalToWorld({ x: n.x * c - n.y * si, y: n.x * si + n.y * c }, inst, p);
        const dir = embeddableLocalDirToWorld({ x: n.dir.x * c - n.dir.y * si, y: n.dir.x * si + n.dir.y * c }, inst, p);
        return { x: pt.x, y: pt.y, dir };
      });
      const facing = (q) => {
        const dx = psu.center.x - q.x, dy = psu.center.y - q.y, l = Math.hypot(dx, dy) || 1;
        return (q.dir.x * dx + q.dir.y * dy) / l;
      };
      const source = candidates.reduce((a, b) => facing(b) > facing(a) + 1e-9 ? b : a);
      const startDepth = n.depth != null ? { depth: n.depth, depthAnchor: n.depthAnchor || 'bottom', rampLength: n.rampLength } : null;
      requests.push({ source, targets: psu.targets, width: 4, layer: 'CABLE_CHANNEL_4',
        owner: { key: 'lightButtons', index }, cableTarget: psu.target, startDepth, connectors: null });
    });
  }

  // Layers a channel must keep clear of: everything milled from the
  // underside or cut through. Not obstacles: the outline (the router keeps
  // its own distance from the edge), reference outlines of bought parts,
  // CNC-only duplicates, top-side work (engraving, the phone slot) and the
  // channels themselves.
  const DIP_SLOPE = 0.15;  // mm of depth per mm along (~8.5 deg)
  const DIP_MARGIN = 1;    // mm, beyond the channel's own half width
  const CONNECTOR_POCKET = { length: 75, width: 13 }; // mm; its depth is the layer's

  const NOT_OBSTACLE = new Set(['OUTLINE', 'PHYSICAL', 'PHYSICAL_BELOW', 'OUTLET_BLOCK_TOP', 'DIMENSIONS', 'CABLE_CHANNEL_4', 'CABLE_CHANNEL_5_5']);
  function isObstacleLayer(layer){
    const def = Layers.get(layer);
    if (!def || def.cnc || def.channelCrossing || NOT_OBSTACLE.has(layer)) return false;
    return !(def.machining && def.machining.side === 'top');
  }

  // Every channel the project asks for (a source with an existing target),
  // routed or not: the layout checks compare it with what got drawn.
  function requestsOf(p){
    const requests = [];
    collectRequests('chargers', Elements.def('wirelessCharger').variants, 4, 'CABLE_CHANNEL_4', p, requests);
    collectRequests('usbChargers', Elements.def('usbCharger').variants, 4, 'CABLE_CHANNEL_4', p, requests);
    collectRequests('usbHubs', Elements.def('usbHub').variants, 5.5, 'CABLE_CHANNEL_5_5', p, requests);
    collectRequests('pults', Elements.def('pult').variants, 5.5, 'CABLE_CHANNEL_5_5', p, requests);
    collectLightRequests(p, requests);
    return requests;
  }

  function buildContours(p){
    const requests = requestsOf(p);
    if (!requests.length) return [];
    const obstacles = [], outlines = [], crossings = [], crossingDepths = [], crossingOwners = [];
    for (const element of Elements.all()){
      if (element.id === 'cableChannels') continue;
      for (const { contour, layer, source } of element.buildContours(p) || []){
        const def = Layers.get(layer);
        if (layer === 'OUTLINE') outlines.push(Geo.tessellateContour(contour, 32, true));
        else if (def && def.channelCrossing) {
          crossings.push(Geo.tessellateContour(contour, 32, true));
          crossingDepths.push(def.machining.depth);
          crossingOwners.push(source || null);
        }
        else if (isObstacleLayer(layer)) obstacles.push(Geo.tessellateContour(contour, 32, true));
      }
    }
    const routed = ChannelRouter.route(requests, obstacles, outlines, crossings);
    const out = [];
    requests.forEach((r, i) => {
      if (!routed[i]) return;
      out.push({ contour: routed[i].contour, layer: r.layer, source: r.owner });
      // A light's channel starts at its own groove's end: no dip there.
      const own = (o) => r.ownCrossing && crossingOwners[o] && crossingOwners[o].key === r.owner.key && crossingOwners[o].index === r.owner.index;
      const keep = crossings.map((_, o) => !own(o));
      for (const dip of dipsOf(routed[i].path, r, crossings.filter((_, o) => keep[o]), crossingDepths.filter((_, o) => keep[o]))) {
        out.push({ contour: dip.contour, layer: 'CABLE_CHANNEL_DIP', source: r.owner, dip: dip.dip });
      }
      for (const contour of connectorPockets(routed[i].path, r.connectors)) {
        out.push({ contour, layer: 'CABLE_CHANNEL_CONNECTOR', source: r.owner });
      }
      if (r.startDepth) out.push({
        contour: routed[i].contour, layer: 'CABLE_CHANNEL_RAMP', source: r.owner,
        ramp: { path: routed[i].path, width: r.width, start: r.startDepth, channelLayer: r.layer },
      });
    });
    return out;
  }

  // ---------- pockets for the connectors along a channel ----------

  // Where the connector pockets lie along a channel, [[s0, s1], ...] (mm from
  // the node), as far as any channel can reach: the router keeps these
  // stretches straight.
  const CONNECTOR_REACH = 6000;
  function connectorStretches(connectors){
    if (!connectors || !(connectors.every > 0)) return null;
    const out = [];
    for (let at = connectors.first; at < CONNECTOR_REACH; at += connectors.every) {
      const c = at + connectors.length / 2;
      out.push([c - CONNECTOR_POCKET.length / 2, c + CONNECTOR_POCKET.length / 2]);
    }
    return out;
  }

  function connectorPockets(path, connectors){
    if (!connectors || !(connectors.every > 0) || !path || path.length < 2) return [];
    const C = withLength(path), total = C[C.length - 1].s;
    const L = CONNECTOR_POCKET.length, hw = CONNECTOR_POCKET.width / 2;
    const out = [];
    for (let at = connectors.first; at < total; at += connectors.every) {
      const from = Math.max(0, Math.min(at + connectors.length / 2 - L / 2, total - L));
      const a = pointAt(C, from), b = pointAt(C, Math.min(total, from + L));
      const dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy);
      if (l < 1e-6) continue;
      const ux = dx / l, uy = dy / l, cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
      const corner = (t, n) => ({ x: cx + ux * t - uy * n, y: cy + uy * t + ux * n, bulge: 0 });
      out.push([corner(-L / 2, hw), corner(L / 2, hw), corner(L / 2, -hw), corner(-L / 2, -hw)]);
    }
    return out;
  }

  // ---------- dips under the grooves a channel crosses ----------

  function segDist(px, py, a, b){
    const dx = b.x - a.x, dy = b.y - a.y, l = dx * dx + dy * dy;
    const t = l ? Math.max(0, Math.min(1, ((px - a.x) * dx + (py - a.y) * dy) / l)) : 0;
    return Math.hypot(px - a.x - t * dx, py - a.y - t * dy);
  }
  function insidePoly(P, x, y){
    let c = false;
    for (let s = 0, t = P.length - 1; s < P.length; t = s++) {
      const a = P[s], b = P[t];
      if ((a.y > y) !== (b.y > y) && x < a.x + (y - a.y) * (b.x - a.x) / (b.y - a.y)) c = !c;
    }
    return c;
  }
  function polyDist(P, x, y){
    if (insidePoly(P, x, y)) return 0;
    let d = Infinity;
    for (let i = 0; i < P.length; i++) d = Math.min(d, segDist(x, y, P[i], P[(i + 1) % P.length]));
    return d;
  }

  // The centerline with its length coordinate s.
  function withLength(path){
    const C = [{ x: path[0].x, y: path[0].y, s: 0 }];
    for (let i = 1; i < path.length; i++) {
      const l = Math.hypot(path[i].x - path[i - 1].x, path[i].y - path[i - 1].y);
      if (l > 1e-9) C.push({ x: path[i].x, y: path[i].y, s: C[C.length - 1].s + l });
    }
    return C;
  }
  function pointAt(C, s){
    for (let i = 1; i < C.length; i++) if (C[i].s >= s - 1e-9) {
      const a = C[i - 1], b = C[i], t = (s - a.s) / ((b.s - a.s) || 1);
      return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, s };
    }
    return C[C.length - 1];
  }
  // The stretch of the centerline from s0 to s1, s counted from s0.
  function stretch(C, s0, s1){
    const out = [pointAt(C, s0)];
    for (const q of C) if (q.s > s0 + 1e-6 && q.s < s1 - 1e-6) out.push(q);
    out.push(pointAt(C, s1));
    return out.map(q => ({ x: q.x, y: q.y, s: q.s - s0 }));
  }
  // Closed contour of a channel stretch: both rails, square ends.
  function stretchContour(pts, hw){
    const rail = (side) => pts.map((q, i) => {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
      const dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy) || 1;
      return { x: q.x - dy / l * hw * side, y: q.y + dx / l * hw * side, bulge: 0 };
    });
    return rail(1).concat(rail(-1).reverse());
  }

  // [{ contour, dip }] for one routed channel: where its centerline comes
  // within half its width + DIP_MARGIN of a crossing groove, merged.
  function dipsOf(path, r, crossings, crossingDepths){
    if (!crossings.length || !path || path.length < 2) return [];
    const channel = Layers.get(r.layer).machining;
    const hw = r.width / 2, reach = hw + DIP_MARGIN;
    const C = withLength(path), total = C[C.length - 1].s;
    // under-groove intervals, sampled every 0.5 mm
    const spans = [];
    const STEP = 0.5, n = Math.max(1, Math.ceil(total / STEP));
    let open = null;
    for (let k = 0; k <= n; k++) {
      const s = total * k / n, q = pointAt(C, s);
      let depth = 0;
      crossings.forEach((P, o) => { if (crossingDepths[o] > depth && polyDist(P, q.x, q.y) <= reach) depth = crossingDepths[o]; });
      if (depth > 0) {
        if (!open) open = { a: s, b: s, groove: depth };
        open.b = s; open.groove = Math.max(open.groove, depth);
      } else if (open) { spans.push(open); open = null; }
    }
    if (open) spans.push(open);
    // slopes on both sides, merged where they meet
    const merged = [];
    for (const sp of spans) {
      const L = sp.groove / DIP_SLOPE;
      const last = merged[merged.length - 1];
      if (last && last.b + last.groove / DIP_SLOPE >= sp.a - L) {
        last.b = sp.b; last.groove = Math.max(last.groove, sp.groove);
      } else merged.push({ ...sp });
    }
    return merged.map(sp => {
      const L = sp.groove / DIP_SLOPE;
      const from = Math.max(0, sp.a - L), to = Math.min(total, sp.b + L);
      const pts = stretch(C, from, to);
      return {
        contour: stretchContour(pts, hw),
        dip: {
          path: pts.map(q => ({ x: q.x, y: q.y })), width: r.width, channelLayer: r.layer,
          // along the stretch: slope down over [0, flat[0]], deep over
          // flat, slope up over [flat[1], length]
          flat: [sp.a - from, sp.b - from], length: to - from,
          baseDepth: channel.depth, depth: channel.depth + sp.groove,
        },
      };
    });
  }

  return { id: 'cableChannels', buildContours, requests: requestsOf };
})());
