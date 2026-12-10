// ============================================================================
// SvgImport — turns an SVG file (e.g. an ArtCAM or Illustrator export)
// into shapes: <circle> -> circle, <rect> -> rect, <path>/<polygon> ->
// path (a path that is exactly two half-circle arcs becomes a circle).
// SVG is Y-down, the editor Y-up: Y is flipped and each contour reversed
// so it stays counter-clockwise. Units are taken as mm.
//
// Path commands: M L H V A Z, absolute and relative. Arcs convert exactly
// when circular (rx = ry, no rotation); curves (C S Q T) and elliptic arcs
// become straight chords and are reported in `warnings`.
// ============================================================================
const SvgImport = (() => {
  function tokens(d){
    const out = [];
    const re = /([MmLlHhVvAaZzCcSsQqTt])|(-?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)/g;
    let m;
    while ((m = re.exec(d))) out.push(m[1] ? { cmd: m[1] } : { n: parseFloat(m[2]) });
    return out;
  }

  const ARGS = { M: 2, L: 2, H: 1, V: 1, A: 7, Z: 0, C: 6, S: 4, Q: 4, T: 2 };

  // Bulge of an SVG arc (Y-down) from p0 to p1.
  function arcBulge(p0, p1, r, large, sweep){
    const chord = Math.hypot(p1.x - p0.x, p1.y - p0.y);
    if (!chord || r < chord / 2 - 1e-9) return 0;
    const half = Math.asin(Math.min(1, chord / (2 * r)));
    const sweepAng = large ? 2 * Math.PI - 2 * half : 2 * half;
    // In SVG's own coordinates sweep=1 is the positive-angle direction,
    // i.e. a positive bulge; toPath negates it when flipping Y.
    return Math.tan(sweepAng / 4) * (sweep ? 1 : -1);
  }

  // -> array of contours, each [{x, y, bulge}] in SVG space
  function pathContours(d, warn){
    const t = tokens(d);
    const contours = [];
    let cur = { x: 0, y: 0 }, start = null, pts = null, i = 0, cmd = null;
    const flush = () => { if (pts && pts.length >= 2) contours.push(pts); pts = null; };
    const lineTo = (p, bulge = 0) => { pts[pts.length - 1].bulge = bulge; pts.push({ x: p.x, y: p.y, bulge: 0 }); cur = p; };
    while (i < t.length) {
      if (t[i].cmd) { cmd = t[i].cmd; i++; }
      if (!cmd) { i++; continue; }
      const U = cmd.toUpperCase(), rel = cmd !== U;
      if (U === 'Z') {
        if (pts && pts.length > 1) {
          const last = pts[pts.length - 1];
          if (Math.hypot(last.x - pts[0].x, last.y - pts[0].y) < 1e-6) pts.pop(); // explicit closing point
        }
        flush();
        if (start) cur = start;
        cmd = null;
        continue;
      }
      const n = ARGS[U];
      const a = [];
      for (let k = 0; k < n && i < t.length && t[i].n !== undefined; k++) a.push(t[i++].n);
      if (a.length < n) break;
      const ox = rel ? cur.x : 0, oy = rel ? cur.y : 0;
      if (U !== 'M' && !pts) pts = [{ x: cur.x, y: cur.y, bulge: 0 }]; // drawing on after Z
      if (U === 'M') {
        flush();
        cur = { x: ox + a[0], y: oy + a[1] };
        start = cur;
        pts = [{ x: cur.x, y: cur.y, bulge: 0 }];
        cmd = rel ? 'l' : 'L';                 // following pairs are line-tos
      } else if (U === 'L') lineTo({ x: ox + a[0], y: oy + a[1] });
      else if (U === 'H') lineTo({ x: (rel ? cur.x : 0) + a[0], y: cur.y });
      else if (U === 'V') lineTo({ x: cur.x, y: (rel ? cur.y : 0) + a[0] });
      else if (U === 'A') {
        const p = { x: ox + a[5], y: oy + a[6] };
        let b = 0;
        if (Math.abs(a[0] - a[1]) < 1e-6 * Math.max(1, a[0])) b = arcBulge(cur, p, a[0], a[3], a[4]);
        else warn.push('эллиптическая дуга заменена хордой');
        lineTo(p, b);
      } else {
        const ex = a[n - 2], ey = a[n - 1];
        warn.push('кривая Безье заменена хордой');
        lineTo({ x: ox + ex, y: oy + ey });
      }
    }
    flush();
    return contours;
  }

  // SVG (Y-down) contour -> Y-up path, counter-clockwise.
  function toPath(verts, layer){
    // flipping Y mirrors the drawing: arcs change direction
    let v = verts.map(p => ({ x: p.x, y: -p.y, bulge: -(p.bulge || 0) }));
    if (Geo.signedArea(v) < 0) v = Geo.reverseContour(v);
    if (v.length === 2 && Math.abs(Math.abs(v[0].bulge) - 1) < 1e-6 && Math.abs(Math.abs(v[1].bulge) - 1) < 1e-6) {
      return { type: 'circle', x: (v[0].x + v[1].x) / 2, y: (v[0].y + v[1].y) / 2, d: Math.hypot(v[1].x - v[0].x, v[1].y - v[0].y), layer };
    }
    return { type: 'path', layer, verts: v };
  }

  // -> { shapes, warnings }, centred on (0,0)
  function parse(text, layer = 'PHYSICAL'){
    const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
    if (doc.querySelector('parsererror')) throw new Error('Невалидный SVG');
    const warn = [];
    const shapes = [];
    const f = (e, a) => parseFloat(e.getAttribute(a) || 0);
    doc.querySelectorAll('path').forEach(p => {
      for (const c of pathContours(p.getAttribute('d') || '', warn)) shapes.push(toPath(c, layer));
    });
    doc.querySelectorAll('polygon, polyline').forEach(p => {
      const n = (p.getAttribute('points') || '').trim().split(/[\s,]+/).map(parseFloat);
      const pts = [];
      for (let k = 0; k + 1 < n.length; k += 2) pts.push({ x: n[k], y: n[k + 1], bulge: 0 });
      if (pts.length >= 3) shapes.push(toPath(pts, layer));
    });
    doc.querySelectorAll('circle').forEach(c => {
      if (f(c, 'r') > 0) shapes.push({ type: 'circle', x: f(c, 'cx'), y: -f(c, 'cy'), d: 2 * f(c, 'r'), layer });
    });
    doc.querySelectorAll('rect').forEach(r => {
      const w = f(r, 'width'), hh = f(r, 'height');
      if (w > 0 && hh > 0) {
        const s = { type: 'rect', x: f(r, 'x') + w / 2, y: -(f(r, 'y') + hh / 2), w, h: hh, layer };
        const rx = f(r, 'rx') || f(r, 'ry');
        if (rx > 0) s.r = rx;
        shapes.push(s);
      }
    });
    if (doc.querySelector('[transform]')) warn.push('атрибуты transform не учитываются');
    if (!shapes.length) throw new Error('В SVG нет фигур (path, polygon, circle, rect)');
    const b = ShapeOps.boundsOf(shapes);
    const c = ShapeOps.center(b);
    const out = shapes.map(s => ShapeOps.move(s, -c.x, -c.y));
    return { shapes: out, warnings: [...new Set(warn)] };
  }

  return { parse };
})();
