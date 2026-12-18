// ============================================================================
// GCodeGeometry — small plain-geometry helpers shared by the G-code modules
// (machine space, offsetting, arc fitting, toolpaths). No machine or G-code
// knowledge here. See docs/gcode.md.
// ============================================================================
const GCodeGeometry = (() => {

  // Polylines are closed rings of {x, y} (last point not repeated); contours
  // are {x, y, bulge} vertices, DXF convention: bulge on a vertex describes
  // the segment to the next one, positive = CCW.

  // Tessellation density of arcs, segments per full circle.
  const ARC_SEGMENTS_PER_CIRCLE = 96;

  // The last digits of sin, cos and atan2 differ between browser versions
  // (and Node). A comparison that geometry makes exactly equal — a 90° corner
  // against the 90° limit, two vertices equally far — must not hang on them,
  // or the same project gives another program after a browser update: such
  // comparisons allow for this much.
  const TIE = 1e-9;

  // Centre of the arc from v to w, or null for a straight segment. For a
  // shallow CCW arc the centre lies to the left of the chord.
  function bulgeCenter(v, w){
    if (Math.abs(v.bulge) < 1e-9) return null;
    const dx = w.x - v.x, dy = w.y - v.y, L = Math.hypot(dx, dy);
    if (L < 1e-9) return null;
    const h = (L / 2) * (1 - v.bulge * v.bulge) / (2 * v.bulge);
    return { x: (v.x + w.x) / 2 - dy / L * h, y: (v.y + w.y) / 2 + dx / L * h };
  }

  function signedArea(pts){
    let a = 0;
    for (let i = 0; i < pts.length; i++){
      const p = pts[i], q = pts[(i + 1) % pts.length];
      a += p.x * q.y - q.x * p.y;
    }
    return a / 2;
  }

  // Machine Y points up, so a positive area is counter-clockwise.
  function ringIsCCW(pts){
    return signedArea(pts) >= 0;
  }

  function reverseRing(pts){
    return [pts[0], ...pts.slice(1).reverse()];
  }

  // The same ring, starting at its bottom-most point of the left-most edge.
  function startAtMinXY(pts){
    let bi = 0;
    for (let i = 1; i < pts.length; i++){
      const p = pts[i], b = pts[bi];
      if (p.x < b.x - 1e-6 || (Math.abs(p.x - b.x) <= 1e-6 && p.y < b.y)) bi = i;
    }
    return [...pts.slice(bi), ...pts.slice(0, bi)];
  }

  // Douglas-Peucker: drops vertices that lie within `tol` of the straight
  // line between their neighbours. Keeps both end points.
  function simplifyPolyline(pts, tol){
    const keep = new Array(pts.length).fill(false);
    keep[0] = keep[pts.length - 1] = true;
    const stack = [[0, pts.length - 1]];
    while (stack.length){
      const [lo, hi] = stack.pop();
      const a = pts[lo], b = pts[hi];
      const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy);
      let worst = -1, wi = -1;
      for (let k = lo + 1; k < hi; k++){
        const d = len < 1e-9
          ? Math.hypot(pts[k].x - a.x, pts[k].y - a.y)
          : Math.abs((pts[k].x - a.x) * dy - (pts[k].y - a.y) * dx) / len;
        if (d > worst + TIE) { worst = d; wi = k; }
      }
      if (worst > tol) { keep[wi] = true; stack.push([lo, wi], [wi, hi]); }
    }
    return pts.filter((_, k) => keep[k]);
  }

  return {
    TIE, ARC_SEGMENTS_PER_CIRCLE, bulgeCenter, signedArea, ringIsCCW, reverseRing, startAtMinXY, simplifyPolyline,
  };
})();
