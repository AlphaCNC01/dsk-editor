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

  // One routing request per source instance that has a target: its node,
  // the candidate target nodes, and the channel's width/layer (fixed per
  // SOURCE element, see the top comment).
  // `key` (the instances' params key) tags the channel with the instance
  // it serves, like every other contour (see Elements).
  function collectRequests(key, sourceVariantsById, width, layer, p, requests){
    (p[key] || []).forEach((instance, index) => {
      if (!instance.cableTarget || instance.cableTarget === 'none') return;
      const variant = sourceVariantsById[instance.type] || sourceVariantsById.standard;
      if (!variant || !variant.cableNode) return;
      const targets = resolveCableTargets(instance.cableTarget, p);
      if (!targets.length) return; // chosen target no longer exists — skip, don't fall back
      const sourcePt = embeddableLocalToWorld(variant.cableNode, instance, p);
      const sourceDir = embeddableLocalDirToWorld(variant.cableNode.dir, instance, p);
      const n = variant.cableNode;
      const startDepth = n.depth != null ? { depth: n.depth, depthAnchor: n.depthAnchor || 'bottom', rampLength: n.rampLength } : null;
      requests.push({ source: { x: sourcePt.x, y: sourcePt.y, dir: sourceDir }, targets, width, layer, owner: { key, index }, cableTarget: instance.cableTarget, startDepth });
    });
  }

  // Layers a channel must keep clear of: everything milled from the
  // underside or cut through. Not obstacles: the outline (the router keeps
  // its own distance from the edge), reference outlines of bought parts,
  // CNC-only duplicates, top-side work (engraving, the phone slot) and the
  // channels themselves.
  const NOT_OBSTACLE = new Set(['OUTLINE', 'PHYSICAL', 'PHYSICAL_BELOW', 'OUTLET_BLOCK_TOP', 'DIMENSIONS', 'CABLE_CHANNEL_4', 'CABLE_CHANNEL_5_5']);
  function isObstacleLayer(layer){
    const def = Layers.get(layer);
    if (!def || def.cnc || NOT_OBSTACLE.has(layer)) return false;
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
    return requests;
  }

  function buildContours(p){
    const requests = requestsOf(p);
    if (!requests.length) return [];
    const obstacles = [], outlines = [];
    for (const element of Elements.all()){
      if (element.id === 'cableChannels') continue;
      for (const { contour, layer } of element.buildContours(p) || []){
        if (layer === 'OUTLINE') outlines.push(Geo.tessellateContour(contour, 32, true));
        else if (isObstacleLayer(layer)) obstacles.push(Geo.tessellateContour(contour, 32, true));
      }
    }
    const routed = ChannelRouter.route(requests, obstacles, outlines);
    const out = [];
    requests.forEach((r, i) => {
      if (!routed[i]) return;
      out.push({ contour: routed[i].contour, layer: r.layer, source: r.owner });
      if (r.startDepth) out.push({
        contour: routed[i].contour, layer: 'CABLE_CHANNEL_RAMP', source: r.owner,
        ramp: { path: routed[i].path, width: r.width, start: r.startDepth, channelLayer: r.layer },
      });
    });
    return out;
  }

  return { id: 'cableChannels', buildContours, requests: requestsOf };
})());
