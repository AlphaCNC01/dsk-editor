// ============================================================================
// Snap — where a pointer position lands: on a shape's key point (vertex,
// centre, edge middle, circle quadrant) or the origin if one is within a
// few pixels, otherwise on the grid. Shift (ortho) keeps the point on the
// horizontal or vertical line through `from`.
// ============================================================================
const Snap = (() => {
  const RADIUS_PX = 10;
  const settings = { grid: true, step: 1, points: true };
  let cache = null; // [{i, x, y, kind}]

  Doc.on((reason) => { if (reason !== 'select') cache = null; });

  function points(){
    if (!cache) {
      cache = [{ i: -1, x: 0, y: 0, kind: 'origin' }];
      Doc.shapes().forEach((s, i) => {
        try { for (const p of ShapeOps.snapPoints(s)) cache.push({ i, ...p }); } catch (e) { /* broken shape: no snaps */ }
      });
    }
    return cache;
  }

  // p: world point. opts.exclude: Set of shape indices to ignore (the ones
  // being moved); opts.from + opts.ortho: constrain to H/V through from;
  // opts.extra: more candidate points [{x,y,kind}].
  function snap(p, { exclude, from, ortho, extra = [], noGrid } = {}){
    let q = { x: p.x, y: p.y };
    if (ortho && from) {
      if (Math.abs(p.x - from.x) > Math.abs(p.y - from.y)) q.y = from.y; else q.x = from.x;
    }
    const tol = RADIUS_PX / Viewport.scale();
    if (settings.points) {
      let best = null, bd = tol;
      for (const c of [...points(), ...extra]) {
        if (exclude && exclude.has(c.i)) continue;
        const d = Math.hypot(c.x - q.x, c.y - q.y);
        if (d < bd) { bd = d; best = c; }
      }
      if (best) {
        const r = { x: best.x, y: best.y, kind: best.kind };
        // keep the ortho constraint: take only the snapped coordinate
        if (ortho && from) { if (q.y === from.y) r.y = from.y; else r.x = from.x; }
        return r;
      }
    }
    if (settings.grid && !noGrid) {
      const st = settings.step;
      const g = (v) => ShapeOps.round(Math.round(v / st) * st);
      if (!(ortho && from && q.x === from.x)) q.x = g(q.x);
      if (!(ortho && from && q.y === from.y)) q.y = g(q.y);
      return { ...q, kind: 'grid' };
    }
    return { x: ShapeOps.round(q.x), y: ShapeOps.round(q.y), kind: 'free' };
  }

  return { settings, snap, invalidate: () => { cache = null; } };
})();
