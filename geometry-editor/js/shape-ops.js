// ============================================================================
// ShapeOps — geometry of one shape as the editor needs it: transforms
// that keep primitives primitives (a rotated rect stays a rect with an
// angle, a mirrored circle stays a circle), snap points, hit testing,
// and the editing handles. Pure functions on shape data (see
// js/core/shapes.js for the shape types); mutating helpers say so.
// ============================================================================
const ShapeOps = (() => {
  const EPS = 1e-9;
  const round = (n) => Math.round(n * 1e6) / 1e6; // kills 6.1e-15 noise from trig

  // ---------- Small vector helpers ----------
  function rot(p, deg, c = { x: 0, y: 0 }){
    if (!deg) return { x: p.x, y: p.y };
    const a = deg * Math.PI / 180, cs = Math.cos(a), sn = Math.sin(a);
    const dx = p.x - c.x, dy = p.y - c.y;
    return { x: c.x + dx * cs - dy * sn, y: c.y + dx * sn + dy * cs };
  }
  function normAngle(a){
    a = ((a % 360) + 360) % 360;
    if (a > 180) a -= 360;
    return round(a);
  }

  // A rect/slot angle of 90 is the same shape as angle 0 with w/h
  // swapped (rect) — keep the simplest form so the file stays readable.
  function normalize(s){
    if (s.type === 'rect' || s.type === 'slot') {
      let a = normAngle(s.angle || 0);
      if (s.type === 'rect' && Math.abs(Math.abs(a) - 90) < 1e-6) { [s.w, s.h] = [s.h, s.w]; a = 0; }
      if (Math.abs(Math.abs(a) - 180) < 1e-6) a = 0;
      if (a) s.angle = a; else delete s.angle;
    }
    for (const k of ['x', 'y', 'w', 'h', 'd', 'r']) if (typeof s[k] === 'number') s[k] = round(s[k]);
    if (s.verts) s.verts = s.verts.map(v => ({ x: round(v.x), y: round(v.y), bulge: round(v.bulge || 0) }));
    return s;
  }

  // ---------- Transforms (mutate s) ----------
  function move(s, dx, dy){
    if (s.type === 'path') s.verts.forEach(v => { v.x += dx; v.y += dy; });
    else { s.x += dx; s.y += dy; }
    return normalize(s);
  }

  function rotate(s, deg, c){
    if (s.type === 'path') {
      s.verts = s.verts.map(v => ({ ...rot(v, deg, c), bulge: v.bulge }));
    } else {
      Object.assign(s, rot(s, deg, c));
      if (s.type === 'rect' || s.type === 'slot') s.angle = (s.angle || 0) + deg;
    }
    return normalize(s);
  }

  // axis: 'x' = mirror left/right (across a vertical line x = c.x),
  //       'y' = mirror up/down (across a horizontal line y = c.y).
  function mirror(s, axis, c){
    if (s.type === 'path') {
      s.verts = Geo.mirror(s.verts, axis === 'x' ? 'vertical' : 'horizontal', c);
    } else {
      if (axis === 'x') s.x = 2 * c.x - s.x; else s.y = 2 * c.y - s.y;
      if (s.angle) s.angle = -s.angle;
    }
    return normalize(s);
  }

  // ---------- Measures ----------
  const parts = (s) => Shapes.shapeToParts(s);
  const polys = (s) => parts(s).map(p => Geo.tessellateContour(p.verts, 72));
  function bounds(s){ return Shapes.partsBounds(parts(s)); }
  function boundsOf(list){
    let b = null;
    for (const s of list) {
      const sb = bounds(s);
      if (!sb) continue;
      b = b ? { minX: Math.min(b.minX, sb.minX), minY: Math.min(b.minY, sb.minY),
                maxX: Math.max(b.maxX, sb.maxX), maxY: Math.max(b.maxY, sb.maxY) } : { ...sb };
    }
    return b;
  }
  const center = (b) => ({ x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 });

  // Snap points of a shape: [{x, y, kind}] — kind: 'vertex', 'center',
  // 'mid' (edge middle), 'quad' (circle quadrant).
  function snapPoints(s){
    const out = [];
    const add = (p, kind) => out.push({ x: p.x, y: p.y, kind });
    if (s.type === 'circle' || s.type === 'hole') {
      add(s, 'center');
      const r = s.type === 'circle' ? s.d / 2 : (Holes.KINDS[s.kind] || { holeDia: 0 }).holeDia / 2;
      for (const [dx, dy] of [[r, 0], [0, r], [-r, 0], [0, -r]]) add({ x: s.x + dx, y: s.y + dy }, 'quad');
      return out;
    }
    if (s.type === 'rect' || s.type === 'slot') add(s, 'center');
    if (s.type === 'slot') {
      const half = Math.max(s.w / 2 - s.d / 2, 0);
      add(rot({ x: s.x - half, y: s.y }, s.angle || 0, s), 'center');
      add(rot({ x: s.x + half, y: s.y }, s.angle || 0, s), 'center');
    }
    for (const { verts } of parts(s)) {
      const n = verts.length;
      verts.forEach((v, i) => {
        add(v, 'vertex');
        const nx = verts[(i + 1) % n];
        if (Math.abs(v.bulge || 0) < EPS) add({ x: (v.x + nx.x) / 2, y: (v.y + nx.y) / 2 }, 'mid');
        else {
          // arc middle: chord middle pushed out by the sagitta
          const mx = (v.x + nx.x) / 2, my = (v.y + nx.y) / 2;
          const dx = nx.x - v.x, dy = nx.y - v.y, len = Math.hypot(dx, dy);
          if (len > EPS) {
            const sag = (v.bulge * len) / 2;
            add({ x: mx + (dy / len) * sag, y: my - (dx / len) * sag }, 'mid');
          }
        }
      });
    }
    return out;
  }

  // ---------- Hit testing ----------
  function segDist(p, a, b){
    const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
    let t = l2 ? ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2 : 0;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
  }
  function polyDist(p, pts){
    let d = Infinity;
    for (let i = 0; i < pts.length; i++) d = Math.min(d, segDist(p, pts[i], pts[(i + 1) % pts.length]));
    return d;
  }
  function inside(p, pts){
    let c = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const a = pts[i], b = pts[j];
      if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c;
    }
    return c;
  }
  const area = (pts) => Math.abs(Geo.signedArea(pts.map(q => ({ x: q.x, y: q.y }))));

  // Which shape is under p? Near an outline (within tol) beats inside;
  // among shapes p is inside, the smallest wins (so a hole inside a big
  // outline is reachable). `cache`: [{i, polys}] precomputed per render.
  function hit(cache, p, tol){
    let best = null;
    for (const { i, polys: ps } of cache) {
      for (const pts of ps) {
        const d = polyDist(p, pts);
        const score = d <= tol ? d : inside(p, pts) ? tol + area(pts) : Infinity;
        if (score < Infinity && (!best || score < best.score)) best = { i, score };
      }
    }
    return best ? best.i : null;
  }

  // ---------- Handles ----------
  // Editing handles of a single selected shape: [{x, y, kind, ...data}].
  // Rect: 8 resize handles (sx, sy in -1/0/1, local frame); circle: one
  // diameter handle; slot: its two ends; path: one per vertex plus an
  // "insert" handle in the middle of each edge.
  function handles(s){
    const out = [];
    if (s.type === 'rect') {
      for (const sx of [-1, 0, 1]) for (const sy of [-1, 0, 1]) {
        if (!sx && !sy) continue;
        out.push({ ...rot({ x: s.x + sx * s.w / 2, y: s.y + sy * s.h / 2 }, s.angle || 0, s), kind: 'resize', sx, sy });
      }
    } else if (s.type === 'circle') {
      out.push({ x: s.x + s.d / 2, y: s.y, kind: 'radius' });
    } else if (s.type === 'slot') {
      for (const end of [-1, 1]) out.push({ ...rot({ x: s.x + end * s.w / 2, y: s.y }, s.angle || 0, s), kind: 'slotEnd', end });
      out.push({ ...rot({ x: s.x, y: s.y + s.d / 2 }, s.angle || 0, s), kind: 'slotWidth' });
    } else if (s.type === 'path') {
      const n = s.verts.length;
      s.verts.forEach((v, i) => {
        out.push({ x: v.x, y: v.y, kind: 'vertex', index: i });
        const nx = s.verts[(i + 1) % n];
        if (Math.abs(v.bulge || 0) < EPS) out.push({ x: (v.x + nx.x) / 2, y: (v.y + nx.y) / 2, kind: 'insert', index: i });
      });
    }
    return out;
  }

  // Drags handle h of s (as it was at drag start, `orig`) to world point p.
  // Returns the new shape (orig is not modified).
  function dragHandle(orig, h, p){
    const s = JSON.parse(JSON.stringify(orig));
    const ang = orig.angle || 0;
    const local = rot(p, -ang, orig);            // p in the shape's own frame
    if (h.kind === 'resize') {
      const fx = orig.x - h.sx * orig.w / 2, fy = orig.y - h.sy * orig.h / 2; // fixed opposite side
      let cx = orig.x, cy = orig.y;
      if (h.sx) { s.w = Math.abs(local.x - fx); cx = (local.x + fx) / 2; }
      if (h.sy) { s.h = Math.abs(local.y - fy); cy = (local.y + fy) / 2; }
      Object.assign(s, rot({ x: cx, y: cy }, ang, orig));
      if (s.r) s.r = Math.min(s.r, s.w / 2, s.h / 2);
    } else if (h.kind === 'radius') {
      s.d = 2 * Math.hypot(p.x - orig.x, p.y - orig.y);
    } else if (h.kind === 'slotEnd') {
      const fixed = orig.x - h.end * orig.w / 2;       // other end, local frame
      const tip = local.x;
      s.w = Math.max(Math.abs(tip - fixed), orig.d);
      Object.assign(s, rot({ x: (tip + fixed) / 2, y: orig.y }, ang, orig));
    } else if (h.kind === 'slotWidth') {
      s.d = Math.min(2 * Math.abs(local.y - orig.y), s.w);
    } else if (h.kind === 'vertex') {
      s.verts[h.index].x = p.x;
      s.verts[h.index].y = p.y;
    }
    return normalize(s);
  }

  // Inserts a vertex into a path after index i (mutates).
  function insertVertex(s, i, p){
    s.verts.splice(i + 1, 0, { x: p.x, y: p.y, bulge: 0 });
    return normalize(s);
  }

  // Rounds the corner at vertex i with radius r (mutates). Only between
  // two straight edges.
  function filletVertex(s, i, r){
    const n = s.verts.length;
    const prev = s.verts[(i - 1 + n) % n], v = s.verts[i], next = s.verts[(i + 1) % n];
    if (Math.abs(prev.bulge || 0) > EPS || Math.abs(v.bulge || 0) > EPS) throw new Error('Скругление — только между двумя прямыми рёбрами');
    const [t1, t2, bulge] = Geo.filletCorner([prev.x, prev.y], [v.x, v.y], [next.x, next.y], r);
    if (!bulge) throw new Error('Этот угол нельзя скруглить');
    // filletCorner's bulge already has the sign of the turn (+ for left)
    s.verts.splice(i, 1, { x: t1[0], y: t1[1], bulge }, { x: t2[0], y: t2[1], bulge: 0 });
    return normalize(s);
  }

  // Shape as a path (rect/circle/slot only; see Shapes.toPath).
  function toPath(s){ return normalize(JSON.parse(JSON.stringify(Shapes.toPath(s)))); }

  // Restores a path's counter-clockwise direction.
  function makeCCW(s){
    if (s.type === 'path' && Geo.signedArea(s.verts) < 0) s.verts = Geo.reverseContour(s.verts);
    return s;
  }

  return {
    rot, normalize, move, rotate, mirror, bounds, boundsOf, center, snapPoints, polys,
    hit, inside, handles, dragHandle, insertVertex, filletVertex, toPath, makeCCW, round,
  };
})();
