// ============================================================================
// GCodeOffset — tool-radius compensation: machine-space shape -> tool-centre
// paths (cavalier-contours, ClipperLib as fallback), climb direction, pocket
// rings, circles analytically. See docs/gcode.md.
// ============================================================================
const GCodeOffset = (() => {
  const { TIE, ARC_SEGMENTS_PER_CIRCLE, bulgeCenter, ringIsCCW, reverseRing, startAtMinXY } = GCodeGeometry;

  // millType (see layers.js):
  //   'outside' - offset OUTWARD by the tool radius (the enclosed shape comes
  //               out full size, e.g. the tabletop's silhouette)
  //   'inside'  - offset INWARD by the tool radius (the opening comes out
  //               full size, e.g. a cutout for an insert)
  //   'contour' - cut exactly on the line
  //   'pocket'  - clear the enclosed area: rings walking inward from the
  //               wall at `stepover` spacing until the rings stop shrinking
  // Offsetting can split one shape into several pieces or consume it
  // entirely, so every offsetter returns an array of rings. Pocket rings come
  // wall first, each tagged with its generation (`gen`, 0 = the wall ring).

  // ---- cavalier-contours: exact, arcs stay arcs ----------------------------
  function cavalierAvailable(){
    return typeof CavalierContours !== 'undefined' && !!CavalierContours.parallelOffset;
  }

  function cavalierPolyline(verts){
    const { Polyline, PlineVertex } = CavalierContours;
    return Polyline.fromVertexes(verts.map(v => new PlineVertex(v.x, v.y, v.bulge)), true);
  }

  // Closed cavalier polyline -> { pts (tessellated exactly on its arcs),
  // centers (every arc's centre) } as the arc fitter wants them.
  function cavalierToPath(pl){
    const n = pl.vertexCount, pts = [], centers = [];
    for (let i = 0; i < n; i++){
      const v = pl.at(i), w = pl.at((i + 1) % n);
      pts.push({ x: v.x, y: v.y });
      const c = bulgeCenter(v, w);
      if (!c) continue;
      if (!centers.some(q => Math.abs(q.x - c.x) < 1e-4 && Math.abs(q.y - c.y) < 1e-4)) centers.push(c);
      const th = 4 * Math.atan(v.bulge); // signed sweep
      const r = Math.hypot(w.x - v.x, w.y - v.y) / (2 * Math.sin(Math.abs(th) / 2));
      const steps = Math.max(1, Math.ceil(Math.abs(th) / (2 * Math.PI / ARC_SEGMENTS_PER_CIRCLE) - TIE));
      const a0 = Math.atan2(v.y - c.y, v.x - c.x);
      for (let k = 1; k < steps; k++){
        const a = a0 + th * k / steps;
        pts.push({ x: c.x + r * Math.cos(a), y: c.y + r * Math.sin(a) });
      }
    }
    return { pts, centers };
  }

  // A slot exactly as wide as the tool offsets to nothing; stepping in by a
  // hair less leaves a hair-thin ring, i.e. the cutter goes along the slot
  // centre line and back (the slot ends up ~0.02 mm wider).
  const SLOT_SLACK = 0.01;

  // [{ pts, centers, gen }], or null if the library is missing or fails
  // (the caller falls back to Clipper). [] = the tool does not fit.
  function cavalierRings(verts, millType, toolRadius, stepover){
    if (!verts || !cavalierAvailable()) return null;
    try {
      const base = cavalierPolyline(verts);
      const off = (pl, d) => CavalierContours.parallelOffset(pl, d, {}).filter(r => r.vertexCount >= 2);
      const areaOf = rs => rs.reduce((t, r) => t + Math.abs(r.area()), 0);
      const inward = pl => {
        const r = off(pl, toolRadius);
        return areaOf(r) > 1e-3 ? r : off(pl, toolRadius - SLOT_SLACK);
      };
      let rings; // [{ pl, gen }]
      if (millType === 'outside') rings = off(base, -toolRadius).map(pl => ({ pl }));
      else if (millType === 'inside') rings = inward(base).map(pl => ({ pl }));
      else if (millType === 'pocket') {
        rings = [];
        let cur = inward(base), curArea = areaOf(cur);
        for (let gen = 0; gen < 500 && cur.length && curArea > 1e-3; gen++){
          rings.push(...cur.map(pl => ({ pl, gen })));
          const next = cur.flatMap(r => off(r, stepover));
          const nextArea = areaOf(next);
          if (!next.length || nextArea < 1e-3 || nextArea >= curArea) break;
          cur = next; curArea = nextArea;
        }
      } else return null;
      return rings.map(({ pl, gen }) => ({ ...cavalierToPath(pl), gen }));
    } catch (e) {
      if (typeof console !== 'undefined') console.warn('cavalier offset failed, using Clipper', e);
      return null;
    }
  }

  // ---- ClipperLib: fallback on the tessellated polyline --------------------
  // Clipper works on integer-scaled polylines only, so arcs come back as
  // short segments and are re-fitted afterwards (fitArcMoves in gcode-arcs.js).
  // 1000x = micron precision, finer than anything the router needs.
  const CLIPPER_SCALE = 1000;

  function requireClipperLib(){
    if (typeof ClipperLib === 'undefined') {
      throw new Error(
        'ClipperLib is not loaded. G-code export needs vendor/clipper.min.js ' +
        '(see index.html) for tool-radius offsetting.'
      );
    }
    return ClipperLib;
  }

  function toClipperPath(pts){
    return pts.map(p => ({ X: Math.round(p.x * CLIPPER_SCALE), Y: Math.round(p.y * CLIPPER_SCALE) }));
  }

  // Outward (dist > 0) or inward (dist < 0), round joins — the way a round
  // end mill actually traces a corner.
  function clipperOffset(pts, dist){
    const CL = requireClipperLib();
    if (Math.abs(dist) < 1e-6) return [pts.map(p => ({ x: p.x, y: p.y }))];
    const co = new CL.ClipperOffset(2, 0.25 * CLIPPER_SCALE);
    co.AddPath(toClipperPath(pts), CL.JoinType.jtRound, CL.EndType.etClosedPolygon);
    const solution = new CL.Paths();
    co.Execute(solution, dist * CLIPPER_SCALE);
    return solution
      .filter(path => path.length >= 3)
      .map(path => path.map(pt => ({ x: pt.X / CLIPPER_SCALE, y: pt.Y / CLIPPER_SCALE })));
  }

  function clipperArea(pts){
    return Math.abs(requireClipperLib().Clipper.Area(toClipperPath(pts))) / (CLIPPER_SCALE * CLIPPER_SCALE);
  }

  // [{ pts, centers, gen }], same contract as cavalierRings.
  function clipperRings(shape, millType, toolRadius, stepover){
    const ring = (pts, gen) => ({ pts, centers: shape.centers, gen });
    if (millType === 'outside') return clipperOffset(shape.pts, toolRadius).map(p => ring(p));
    if (millType === 'inside')  return clipperOffset(shape.pts, -toolRadius).map(p => ring(p));
    if (millType === 'pocket') {
      // Clipper rings are not tagged with a generation: they are never
      // linked at depth (see ringGroupMoves in gcode-toolpath.js), each is entered on its own.
      const rings = [];
      const areaOf = rs => rs.reduce((sum, r) => sum + clipperArea(r), 0);
      let cur = clipperOffset(shape.pts, -toolRadius), curArea = areaOf(cur);
      rings.push(...cur);
      for (let guard = 0; guard < 500 && cur.length > 0; guard++){
        const next = cur.flatMap(r => clipperOffset(r, -stepover));
        const nextArea = areaOf(next);
        if (next.length === 0 || nextArea < 1e-3 || nextArea >= curArea) break;
        rings.push(...next);
        cur = next; curArea = nextArea;
      }
      return rings.map(p => ring(p));
    }
    return [ring(shape.pts)]; // 'contour'
  }

  // ---- Tool paths of one shape ---------------------------------------------
  // Returns polyline paths [{ pts, centers, gen }] and/or circular paths
  // [{ circle: {cx, cy}, radii, ccw, centerLine? }] — one circular path cuts
  // every ring in `radii` (outermost first) in one go. Everything is cut
  // climb-style: inside cuts counter-clockwise (G3), outside cuts clockwise
  // (G2), as in the reference programs. `minXYStart`: start every ring at its
  // bottom-left (e.g. the T-slot base).
  function buildShapePaths(shape, millType, toolRadius, stepover, minXYStart){
    if (shape.circle) return circlePaths(shape.circle, millType, toolRadius, stepover);
    const wantCCW = millType !== 'outside';
    const rings = cavalierRings(shape.verts, millType, toolRadius, stepover)
      || clipperRings(shape, millType, toolRadius, stepover);
    // Pockets are cut from the inside out, so the wall ring — the surface
    // that stays — is the LAST cut, with only a stepover's worth of material
    // left on it, instead of the first, full-width one.
    if (millType === 'pocket') rings.reverse();
    return rings.map(({ pts, centers, gen }) => {
      if (ringIsCCW(pts) !== wantCCW) pts = reverseRing(pts);
      return { pts: minXYStart ? startAtMinXY(pts) : pts, centers, gen };
    });
  }

  function circlePaths({ cx, cy, r }, millType, toolRadius, stepover){
    const MIN_R = 1e-3;
    const one = (rr, ccw) => [{ circle: { cx, cy }, radii: [rr], ccw }];
    if (millType === 'outside') return one(r + toolRadius, false);
    if (millType === 'inside')  return r - toolRadius > MIN_R ? one(r - toolRadius, true) : [];
    if (millType === 'pocket') {
      // Concentric rings from the wall inward (the wall ring first, as in
      // the shop's own hole programs). When the core left inside a ring is
      // no wider than the tool, it is cleared by a straight pass to the
      // centre instead of one more tiny ring.
      const radii = [];
      let centerLine = false;
      for (let rr = r - toolRadius; rr > MIN_R && radii.length < 500; rr -= stepover) {
        radii.push(rr);
        const core = rr - toolRadius;
        if (core <= toolRadius) { centerLine = core > 0.01; break; }
      }
      return radii.length ? [{ circle: { cx, cy }, radii, ccw: true, centerLine }] : [];
    }
    return one(r, true); // 'contour'
  }

  return {
    buildShapePaths, cavalierAvailable, cavalierPolyline, cavalierToPath,
  };
})();
