// ============================================================================
// GCodeToolpath — tool-centre paths -> abstract moves: depth passes, entry
// strategies (plunge / zigzag / spiral), circles and holes, pocket rings
// linked at depth, the T-slot raster. This file knows nothing about G-code
// text — formatting, modal state and the controller's dialect live in
// gcode-post.js. See docs/gcode.md.
//
// Pipeline of the geometry half: gcode-machine.js (machine-space shapes) ->
// gcode-offset.js (tool-radius compensation) -> this file, which uses
// gcode-arcs.js to turn each lap into lines and arcs.
//
// Move shapes (absolute machine coordinates, mm; any axis may be omitted):
//   { t: 'rapid', x?, y?, z? }        -> G0
//   { t: 'line',  x?, y?, z?, f? }    -> G1  (f = feed, mm/min)
//   { t: 'arc', cw, x, y, i, j, f? }  -> G2 (cw) / G3 (ccw), i/j = centre
//                                        offset from the arc's start.
// Arcs are flat (constant Z): the controller does not handle them with a Z
// change, so any move that descends is a G1 line.
//
// The move builders take a `cut`:
//   { thickness, targetZ, tool, safeZ, feed, entry }
// thickness = top of the board (Z0 is the table), targetZ = final depth,
// startZ (optional) = where the first pass starts, if not at the face,
// tool = cutter from GCodeProfile, entry = 'plunge' | 'zigzag' | 'spiral'.
// ============================================================================
const GCodeToolpath = (() => {
  const { simplifyPolyline } = GCodeGeometry;
  const { fitArcMoves, lapMoves } = GCodeArcs;
  const { cavalierAvailable, cavalierPolyline, cavalierToPath } = GCodeOffset;

  // ==========================================================================
  // Depth passes and entry strategies
  // ==========================================================================
  // The Z of the bottom of each of `count` equal passes from fromZ down.
  function depthSteps(fromZ, targetZ, count){
    const total = fromZ - targetZ;
    return Array.from({ length: count }, (_, k) => k === count - 1 ? targetZ : fromZ - (total * (k + 1) / count));
  }

  // Passes of at most tool.depthPerPass each; none if there is nothing to cut.
  function depthPasses(fromZ, targetZ, tool){
    const total = fromZ - targetZ;
    if (total <= 1e-6) return [];
    return depthSteps(fromZ, targetZ, Math.max(1, Math.ceil(total / tool.depthPerPass)));
  }

  // Where the first pass starts: the board's face, or the floor of the
  // shallower pocket this one deepens (cut.startZ, from the layer's
  // machining.startDepth).
  function startZOf(cut){
    return cut.startZ != null && cut.startZ < cut.thickness ? cut.startZ : cut.thickness;
  }

  // A pass: { fromZ, toZ, feed, entry, diameter, down } — down: the tool is
  // already at fromZ at the path's start (otherwise it is above it).
  function passFor(cut, fromZ, toZ, down){
    return { fromZ, toZ, feed: cut.feed, entry: cut.entry, diameter: cut.tool.diameter, down };
  }

  function feedDownTo(moves, pass){
    if (!pass.down) moves.push({ t: 'line', z: pass.fromZ, f: pass.feed });
  }

  // How steep the helical / spiral descent may be: one turn per pass, more
  // turns only to stay under this (a tiny circle cut very deep).
  const HELIX_MAX_ANGLE = 60 * Math.PI / 180;
  // Straight G1 segments per turn of a circle's helix.
  const HELIX_SEGMENTS = 40;
  // A spiral that would descend shallower than this in one lap (a very long
  // contour) is entered by zigzag instead.
  const SPIRAL_MIN_ANGLE = 3 * Math.PI / 180;
  const SPIRAL_SIMPLIFY_TOLERANCE = 0.02; // mm, descent path only
  // Zigzag legs: ZIGZAG_LENGTH_FACTOR tool diameters long in XY (a 4 mm bit
  // always zigzags over 5 mm), descending at about ZIGZAG_ANGLE.
  const ZIGZAG_LENGTH_FACTOR = 1.25;
  const ZIGZAG_ANGLE = 45 * Math.PI / 180;

  // One depth pass of a closed path { pts, centers }, starting and ending at
  // pts[0]:
  //   'plunge' — straight down at the start point (engraving)
  //   'zigzag' — ramp down bouncing along the start of the contour
  //   'spiral' — descend a little along each lap (G1 only: arcs can't
  //              change Z)
  // each followed by one flat lap of the contour at full depth.
  function entryPassMoves(moves, path, pass){
    const { fromZ, toZ, feed } = pass;
    if (pass.entry === 'plunge' || toZ >= fromZ - 1e-9) {
      feedDownTo(moves, pass);
      if (toZ < fromZ - 1e-9) moves.push(pass.down ? { t: 'line', z: toZ, f: feed } : { t: 'line', z: toZ });
    } else if (pass.entry !== 'spiral' || !spiralDescent(moves, path.pts, pass)) {
      zigzagDescent(moves, path.pts, pass);
    }
    moves.push(...lapMoves(path));
  }

  // Back and forth along the first stretch of the contour, an even number of
  // legs so the last one ends back at the start, at full depth.
  function zigzagDescent(moves, pts, pass){
    const { fromZ, toZ } = pass;
    const n = pts.length;
    const cum = [0];
    for (let i = 1; i <= n; i++) cum.push(cum[i - 1] + Math.hypot(pts[i % n].x - pts[i - 1].x, pts[i % n].y - pts[i - 1].y));
    const L = Math.min(ZIGZAG_LENGTH_FACTOR * pass.diameter, cum[n] / 2);
    // The ramp stretch R: start point, every vertex before L, the point at L.
    const R = [{ x: pts[0].x, y: pts[0].y, c: 0 }];
    for (let i = 1; i < n && cum[i] < L - 1e-9; i++) R.push({ x: pts[i].x, y: pts[i].y, c: cum[i] });
    const j = R.length;
    const a = pts[j - 1], b = pts[j % n], t = (L - cum[j - 1]) / ((cum[j] - cum[j - 1]) || 1);
    R.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, c: L });
    const depth = fromZ - toZ;
    let legs = Math.max(2, Math.ceil(depth / (L * Math.tan(ZIGZAG_ANGLE)) - 1e-9));
    if (legs % 2) legs++;
    feedDownTo(moves, pass);
    for (let k = 0; k < legs; k++){
      const z0 = fromZ - depth * k / legs, dz = -depth / legs;
      if (k % 2 === 0) for (let m = 1; m < R.length; m++) moves.push({ t: 'line', x: R[m].x, y: R[m].y, z: z0 + dz * R[m].c / L });
      else for (let m = R.length - 2; m >= 0; m--) moves.push({ t: 'line', x: R[m].x, y: R[m].y, z: z0 + dz * (L - R[m].c) / L });
      if (k === legs - 1) moves[moves.length - 1].z = toZ;
    }
  }

  // Descends along whole laps of the contour (straight runs thinned out: the
  // descent only has to be a descending path, the floor lap after it is the
  // one that must be exact). False if the contour is unfit for it (too long
  // to descend steeply enough, or degenerate) — nothing is pushed then.
  function spiralDescent(moves, pts, pass){
    const { fromZ, toZ } = pass;
    const lap = simplifyPolyline(pts.concat([pts[0]]), SPIRAL_SIMPLIFY_TOLERANCE);
    const seg = [];
    let total = 0;
    for (let i = 1; i < lap.length; i++){
      seg.push(Math.hypot(lap[i].x - lap[i - 1].x, lap[i].y - lap[i - 1].y));
      total += seg[i - 1];
    }
    if (total <= 1e-6) return false;
    const laps = Math.max(1, Math.ceil((fromZ - toZ) / (total * Math.tan(HELIX_MAX_ANGLE)) - 1e-9));
    if ((fromZ - toZ) / (total * laps) < Math.tan(SPIRAL_MIN_ANGLE)) return false;
    feedDownTo(moves, pass);
    const span = total * laps;
    let run = 0;
    for (let l = 0; l < laps; l++){
      for (let i = 1; i < lap.length; i++){
        run += seg[i - 1];
        const z = (l === laps - 1 && i === lap.length - 1) ? toZ : fromZ + (toZ - fromZ) * run / span;
        moves.push({ t: 'line', x: lap[i].x, y: lap[i].y, z });
      }
    }
    return true;
  }

  // ==========================================================================
  // Move builders
  // ==========================================================================
  // Every builder starts with a rapid to the start point (the tool is at
  // safe height) and ends with a retract to cut.safeZ.

  // One path from buildShapePaths over all depth passes. `link` (optional,
  // circles only): { continueZ } — the tool is already down at the centre of
  // this circle at that Z (a shallower cut of the same place just finished),
  // so no rapid and no plunge; { keepDown } — no retract afterwards, the next
  // cut continues from here.
  function toolpathMoves(path, cut, link){
    if (path.circle) return circleMoves(path, cut, link);
    // Minimum 2 vertices: the absolute floor for "is this a shape at all".
    if (!path.pts || path.pts.length < 2) return [];
    /** @type {Move[]} */
    const moves = [{ t: 'rapid', x: path.pts[0].x, y: path.pts[0].y }];
    let fromZ = startZOf(cut);
    for (const toZ of depthPasses(fromZ, cut.targetZ, cut.tool)){
      entryPassMoves(moves, path, passFor(cut, fromZ, toZ, false));
      fromZ = toZ;
    }
    moves.push({ t: 'rapid', z: cut.safeZ });
    return moves;
  }

  // Each pass: helical descent on the outermost ring — the wall — then that
  // ring as a full circle of four 90° arcs, then the inner rings joined by
  // short straight steps along +X without lifting, and finally a straight
  // pass to the centre if a core is left; the shop's own hole programs do it
  // this way. Every ring starts and ends at angle 0 (its +X point).
  function circleMoves(path, cut, link){
    const { cx, cy } = path.circle;
    const dir = path.ccw ? 1 : -1;
    const at = (rr, a) => ({ x: cx + rr * Math.cos(a), y: cy + rr * Math.sin(a) });
    const r0 = path.radii[0];
    const continueZ = link && link.continueZ;
    const linked = continueZ !== undefined;
    const startZ = linked ? continueZ : startZOf(cut);
    /** @type {Move[]} */
    const moves = [linked ? { t: 'line', x: cx + r0, y: cy } : { t: 'rapid', x: cx + r0, y: cy }];
    let fromZ = startZ;
    depthPasses(startZ, cut.targetZ, cut.tool).forEach((toZ, pass) => {
      // Back to the wall ring at the (already cleared) previous depth.
      if (pass > 0) moves.push({ t: 'line', x: cx + r0, y: cy });
      if (!(pass === 0 && linked)) moves.push({ t: 'line', z: fromZ, f: cut.feed });
      if (cut.entry === 'plunge') {
        moves.push({ t: 'line', z: toZ });
      } else {
        const revs = Math.max(1, Math.ceil((fromZ - toZ) / (2 * Math.PI * r0 * Math.tan(HELIX_MAX_ANGLE)) - 1e-9));
        const steps = revs * HELIX_SEGMENTS;
        for (let m = 1; m <= steps; m++){
          const p = at(r0, dir * 2 * Math.PI * m / HELIX_SEGMENTS);
          moves.push({ t: 'line', x: p.x, y: p.y, z: m === steps ? toZ : fromZ + (toZ - fromZ) * m / steps });
        }
      }
      path.radii.forEach((rr, k) => {
        if (k > 0) moves.push({ t: 'line', x: cx + rr, y: cy });
        for (let q = 1; q <= 4; q++){
          const p0 = at(rr, dir * (q - 1) * Math.PI / 2);
          const p1 = q === 4 ? { x: cx + rr, y: cy } : at(rr, dir * q * Math.PI / 2);
          moves.push({ t: 'arc', cw: !path.ccw, x: p1.x, y: p1.y, i: cx - p0.x, j: cy - p0.y });
        }
      });
      if (path.centerLine) moves.push({ t: 'line', x: cx, y: cy });
      fromZ = toZ;
    });
    if (!(link && link.keepDown)) moves.push({ t: 'rapid', z: cut.safeZ });
    return moves;
  }

  // ---- Concentric rings of one pocket, linked without lifting --------------
  // A link (straight G1 at depth) from one ring to the next is allowed when
  // it stays inside the wall ring (gen 0 = the tool-centre region of the
  // pocket): then it can never touch the wall, even if offsetting split the
  // pocket into several pieces (a link between pieces crosses the wall ring).
  function segCross(a, b, c, d){
    const o = (p, q, r) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
    const e = 1e-6;
    const d1 = o(a, b, c), d2 = o(a, b, d), d3 = o(c, d, a), d4 = o(c, d, b);
    return ((d1 > e && d2 < -e) || (d1 < -e && d2 > e)) && ((d3 > e && d4 < -e) || (d3 < -e && d4 > e));
  }

  function linkInsideWall(a, b, walls){
    let inside = false;
    const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    for (const w of walls){
      const n = w.length;
      for (let i = 0; i < n; i++){
        const c = w[i], d = w[(i + 1) % n];
        if (segCross(a, b, c, d)) return false;
        if ((c.y > m.y) !== (d.y > m.y) && m.x < (d.x - c.x) * (m.y - c.y) / (d.y - c.y) + c.x) inside = !inside;
      }
    }
    return inside;
  }

  // All rings of one pocket (ordered inside-out, each with .gen). Each depth
  // pass: entry on the first ring, then the other rings one after another,
  // linked at depth where the link is safe, otherwise lifted and re-entered.
  function ringGroupMoves(paths, cut){
    const walls = paths.filter(p => p.gen === 0).map(p => p.pts);
    /** @type {Move[]} */
    const moves = [{ t: 'rapid', x: paths[0].pts[0].x, y: paths[0].pts[0].y }];
    let fromZ = startZOf(cut), at = null; // at = where the tool is (null: lifted)
    for (const toZ of depthPasses(fromZ, cut.targetZ, cut.tool)){
      paths.forEach((path, k) => {
        const s = path.pts[0];
        if (at && linkInsideWall(at, s, walls)) {
          // At the depth the tool already is at: the cleared pocket of the
          // previous pass (first ring) or of this pass (the others).
          moves.push({ t: 'line', x: s.x, y: s.y, z: k === 0 ? fromZ : toZ });
          if (k === 0) entryPassMoves(moves, path, passFor(cut, fromZ, toZ, true));
          else moves.push(...lapMoves(path));
        } else {
          if (at) moves.push({ t: 'rapid', z: cut.safeZ }, { t: 'rapid', x: s.x, y: s.y });
          entryPassMoves(moves, path, passFor(cut, fromZ, toZ, false));
        }
        at = s;
      });
      fromZ = toZ;
    }
    moves.push({ t: 'rapid', z: cut.safeZ });
    return moves;
  }

  // ---- Raster pocket (see TSLOT_ENTRY in layers.js) ------------------------
  // Clears the whole region (machine-space vertices with bulges, CCW) with
  // parallel passes RASTER_STEP apart, advancing along `dir` — from the side
  // where there is no material (the region reaches out into the air) inward,
  // so the cutter never takes more than RASTER_STEP of material per pass —
  // then laps the region's own contour. `stages` equal depth stages from the
  // top down; every stage starts from the air side again. Returns
  // { start, moves }, [] if the tool does not fit, or null if it cannot be
  // done (no library, a pass that would cross the region twice). All moves
  // are marked `air`: the approach is meant to leave the board on the air
  // side, so the preview does not flag it.
  const RASTER_STEP = 1; // mm
  /** @returns {any} { start, moves }; null or no moves: not built */
  function rasterPocketMoves(verts, dir, cut, stages){
    if (!verts || !cavalierAvailable()) return null;
    const rings = CavalierContours.parallelOffset(cavalierPolyline(verts), cut.tool.diameter / 2, {}).filter(r => r.vertexCount >= 3);
    if (!rings.length) return [];
    rings.sort((a, b) => Math.abs(b.area()) - Math.abs(a.area()));
    const { pts, centers } = cavalierToPath(rings[0]);
    const lines = rasterLines(pts, dir);
    if (!lines) return null;
    if (!lines.length) return [];
    /** @type {Move[]} */
    const moves = [];
    const first = lines[0].a;
    for (const toZ of depthSteps(cut.thickness, cut.targetZ, stages)){
      moves.push({ t: 'rapid', x: first.x, y: first.y });
      moves.push({ t: 'rapid', z: cut.thickness + 2 });
      moves.push({ t: 'line', z: toZ, f: cut.feed }); // down in the air, outside the board
      let last = first;
      lines.forEach((ln, k) => {
        const [p, q] = k % 2 === 0 ? [ln.a, ln.b] : [ln.b, ln.a];
        moves.push({ t: 'line', x: p.x, y: p.y });
        moves.push({ t: 'line', x: q.x, y: q.y });
        last = q;
      });
      // Lap the contour, starting where the raster ended (that point is on it).
      const ring = ringFromNearest(pts, last);
      moves.push({ t: 'line', x: ring[0].x, y: ring[0].y });
      moves.push(...fitArcMoves(ring.concat([ring[0]]), centers));
      moves.push({ t: 'rapid', z: cut.safeZ });
    }
    moves.forEach(m => { m.air = true; });
    return { start: first, moves };
  }

  // Raster passes across the ring, perpendicular to `dir`, ordered along it:
  // [{ a, b }], or null if a pass would cross the ring more than once.
  function rasterLines(pts, dir){
    const len = Math.hypot(dir.x, dir.y) || 1;
    const d = { x: dir.x / len, y: dir.y / len }, nrm = { x: -d.y, y: d.x };
    const U = pts.map(q => q.x * d.x + q.y * d.y);
    const uMin = Math.min(...U), uMax = Math.max(...U);
    const at = (u, v) => ({ x: d.x * u + nrm.x * v, y: d.y * u + nrm.y * v });
    const lines = [];
    for (let u = uMin + 1e-3; u < uMax; u += RASTER_STEP){
      const vs = [];
      for (let i = 0; i < pts.length; i++){
        const j = (i + 1) % pts.length;
        if ((U[i] - u) * (U[j] - u) < 0) {
          const t = (u - U[i]) / (U[j] - U[i]);
          const x = pts[i].x + (pts[j].x - pts[i].x) * t, y = pts[i].y + (pts[j].y - pts[i].y) * t;
          vs.push(x * nrm.x + y * nrm.y);
        }
      }
      if (vs.length !== 2) { if (vs.length) return null; continue; }
      vs.sort((a, b) => a - b);
      lines.push({ a: at(u, vs[0]), b: at(u, vs[1]) });
    }
    return lines;
  }

  // The ring re-started at its point nearest to p (inserted on its edge).
  function ringFromNearest(pts, p){
    let bi = 0, bt = 0, bd = Infinity;
    for (let i = 0; i < pts.length; i++){
      const a = pts[i], b = pts[(i + 1) % pts.length];
      const ex = b.x - a.x, ey = b.y - a.y, l2 = ex * ex + ey * ey || 1;
      const t = Math.max(0, Math.min(1, ((p.x - a.x) * ex + (p.y - a.y) * ey) / l2));
      const dd = Math.hypot(a.x + ex * t - p.x, a.y + ey * t - p.y);
      if (dd < bd) { bd = dd; bi = i; bt = t; }
    }
    const a = pts[bi], b = pts[(bi + 1) % pts.length];
    const sp = { x: a.x + (b.x - a.x) * bt, y: a.y + (b.y - a.y) * bt };
    return [sp, ...pts.slice(bi + 1), ...pts.slice(0, bi + 1)];
  }

  // ---- Sloped start of a cable channel (CABLE_CHANNEL_RAMP) ---------------
  // `pts`: the channel's centerline from its source node, machine space.
  // The floor is at startDepth at the node and rises evenly to endDepth
  // (the channel's own depth, already cut by the channel itself) over
  // rampLength, by default RAMP_SLOPE (mm of depth per mm along). The tool
  // enters RAMP_LEAD_IN behind the node, inside the pocket the channel
  // starts in (milled to startDepth before: the ramp layer has a higher
  // `order`), so it goes down in the air. Each pass runs out and back along
  // the two rails (the channel's width minus the tool, or the centerline
  // alone when the tool is as wide as the channel), at most
  // tool.depthPerPass below the previous one, and only as far as there is
  // something left to cut. Returns null if the tool is wider than the channel.
  const RAMP_SLOPE = 0.2;
  function rampMoves(pts, ramp, cut){
    const { width, startDepth, endDepth } = ramp;
    const { thickness, tool } = cut;
    const r = tool.diameter / 2, o = width / 2 - r;
    if (o < -1e-6 || pts.length < 2) return null;
    const L = ramp.rampLength > 0 ? ramp.rampLength : (startDepth - endDepth) / RAMP_SLOPE;
    const floorAt = (s) => s <= 0 ? startDepth : s >= L ? endDepth : startDepth - (startDepth - endDepth) * s / L;
    const sAtDepth = (d) => (startDepth - d) / (startDepth - endDepth) * L;
    const lead = r + 1;
    // centerline with its length coordinate s, the lead-in behind the node
    const d0x = pts[1].x - pts[0].x, d0y = pts[1].y - pts[0].y, l0 = Math.hypot(d0x, d0y) || 1;
    const C = [{ x: pts[0].x - d0x / l0 * lead, y: pts[0].y - d0y / l0 * lead, s: -lead }, { x: pts[0].x, y: pts[0].y, s: 0 }];
    for (let i = 1; i < pts.length; i++) C.push({ x: pts[i].x, y: pts[i].y, s: C[C.length - 1].s + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y) });
    const total = C[C.length - 1].s;
    const pointAt = (sv) => {
      for (let i = 1; i < C.length; i++) if (C[i].s >= sv - 1e-9) {
        const a = C[i - 1], b = C[i], t = (sv - a.s) / ((b.s - a.s) || 1);
        return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, s: sv };
      }
      return C[C.length - 1];
    };
    // the centerline up to sEnd, with extra vertices at the given s values
    const clip = (sEnd, extra) => {
      const out = C.filter(q => q.s < sEnd - 1e-6);
      for (const sv of extra) if (sv > -lead + 1e-6 && sv < sEnd - 1e-6 && !out.some(q => Math.abs(q.s - sv) < 1e-6)) out.push(pointAt(sv));
      out.push(pointAt(sEnd));
      return out.sort((a, b) => a.s - b.s);
    };
    const rail = (line, side) => line.map((q, i) => {
      const a = line[Math.max(0, i - 1)], b = line[Math.min(line.length - 1, i + 1)];
      const dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy) || 1;
      return { x: q.x - dy / l * o * side, y: q.y + dx / l * o * side, s: q.s };
    });
    const zOf = (d) => Geo.cleanRound(thickness - d, 3);
    const n = Math.max(1, Math.ceil((startDepth - endDepth) / tool.depthPerPass - 1e-9));
    /** @type {Move[]} */
    const moves = [];
    let prev = endDepth;
    for (let k = 1; k <= n; k++){
      const d = k === n ? startDepth : endDepth + (startDepth - endDepth) * k / n;
      const sEnd = Math.min(total, sAtDepth(prev));
      const line = clip(sEnd, [0, sAtDepth(d)]);
      const loop = o > 1e-6 ? rail(line, 1).concat(rail(line, -1).reverse()) : line.concat(line.slice(0, -1).reverse());
      if (k === 1) moves.push({ t: 'rapid', x: loop[0].x, y: loop[0].y }, { t: 'rapid', z: thickness + 2 });
      moves.push({ t: 'line', z: zOf(d), f: cut.feed });
      for (const q of loop.slice(1).concat([loop[0]])) moves.push({ t: 'line', x: q.x, y: q.y, z: zOf(Math.min(d, floorAt(q.s))) });
      prev = d;
    }
    moves.push({ t: 'rapid', z: cut.safeZ });
    return moves;
  }

  // ---- A cable channel's dip under a groove (CABLE_CHANNEL_DIP) -----------
  // `pts`: the channel's centerline over the dip's stretch, machine space.
  // The floor is the channel's own (baseDepth, already cut by the channel:
  // the dip layer has a higher `order`) at both ends, slopes evenly down to
  // `depth` by flat[0] (mm along), stays there to flat[1] and slopes back up
  // to the end. The tool goes down in the channel at the stretch's start;
  // each pass runs out and back along the two rails (or the centerline when
  // the tool is as wide as the channel) over the part still deeper than the
  // previous pass, at most tool.depthPerPass below it, following the slopes;
  // between passes it moves along the channel at its own depth. Returns null
  // if the tool is wider than the channel.
  function dipMoves(pts, dip, cut){
    const { width, baseDepth, depth, flat } = dip;
    const { thickness, tool } = cut;
    const r = tool.diameter / 2, o = width / 2 - r;
    if (o < -1e-6 || pts.length < 2 || !(depth > baseDepth)) return null;
    const C = [{ x: pts[0].x, y: pts[0].y, s: 0 }];
    for (let i = 1; i < pts.length; i++) C.push({ x: pts[i].x, y: pts[i].y, s: C[C.length - 1].s + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y) });
    const total = C[C.length - 1].s;
    const [f0, f1] = [Math.max(0, Math.min(total, flat[0])), Math.max(0, Math.min(total, flat[1]))];
    const span = depth - baseDepth;
    const floorAt = (sv) => sv < f0 ? baseDepth + span * (f0 > 0 ? sv / f0 : 1)
      : sv > f1 ? baseDepth + span * (total > f1 ? (total - sv) / (total - f1) : 1) : depth;
    // where the floor slopes through depth d, on the way down / up
    const downAt = (d) => f0 * (d - baseDepth) / span;
    const upAt = (d) => total - (total - f1) * (d - baseDepth) / span;
    const pointAt = (sv) => {
      for (let i = 1; i < C.length; i++) if (C[i].s >= sv - 1e-9) {
        const a = C[i - 1], b = C[i], t = (sv - a.s) / ((b.s - a.s) || 1);
        return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, s: sv };
      }
      return C[C.length - 1];
    };
    const clip = (s0, s1, extra) => {
      const out = [pointAt(s0)];
      for (const q of C) if (q.s > s0 + 1e-6 && q.s < s1 - 1e-6) out.push(q);
      for (const sv of extra) if (sv > s0 + 1e-6 && sv < s1 - 1e-6 && !out.some(q => Math.abs(q.s - sv) < 1e-6)) out.push(pointAt(sv));
      out.push(pointAt(s1));
      return out.sort((a, b) => a.s - b.s);
    };
    const rail = (line, side) => line.map((q) => {
      const a = pointAt(Math.max(0, q.s - 0.5)), b = pointAt(Math.min(total, q.s + 0.5));
      const dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy) || 1;
      return { x: q.x - dy / l * o * side, y: q.y + dx / l * o * side, s: q.s };
    });
    const zOf = (d) => Geo.cleanRound(thickness - d, 3);
    const n = Math.max(1, Math.ceil(span / tool.depthPerPass - 1e-9));
    /** @type {Move[]} */
    const moves = [];
    let prev = baseDepth, at = null;
    for (let k = 1; k <= n; k++){
      const d = k === n ? depth : baseDepth + span * k / n;
      const s0 = downAt(prev), s1 = upAt(prev);
      const line = clip(s0, s1, [downAt(d), upAt(d), f0, f1]);
      const loop = o > 1e-6 ? rail(line, 1).concat(rail(line, -1).reverse()) : line.concat(line.slice(0, -1).reverse());
      if (k === 1) {
        moves.push({ t: 'rapid', x: loop[0].x, y: loop[0].y }, { t: 'rapid', z: thickness + 2 });
        moves.push({ t: 'line', z: zOf(baseDepth), f: cut.feed });
      } else {
        // along the channel at its own depth, to where this pass starts
        for (const q of rail(clip(at, s0, []), 1).slice(1)) moves.push({ t: 'line', x: q.x, y: q.y, z: zOf(baseDepth) });
      }
      for (const q of loop.slice(1).concat([loop[0]])) moves.push({ t: 'line', x: q.x, y: q.y, z: zOf(Math.min(d, floorAt(q.s))) });
      moves.push({ t: 'line', z: zOf(baseDepth) });
      prev = d; at = s0;
    }
    moves.push({ t: 'rapid', z: cut.safeZ });
    return moves;
  }

  return {
    toolpathMoves, ringGroupMoves, rasterPocketMoves, rampMoves, dipMoves,
  };
})();
