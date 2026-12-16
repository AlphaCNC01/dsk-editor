// ============================================================================
// ElementSheet — the drawing sheet of one element variant: the geometry to
// scale on an A4/A3 sheet with a frame and title block, overall dimensions,
// ordinate dimensions of every hole/circle/rect/slot centre from the
// element's (0,0), and a table of shapes with their sizes and how each layer
// is milled. Pure geometry, no DOM: the same sheet is built in the geometry
// editor (geometry-editor/js/sheet-view.js) and in Node (tools/sheet.js).
//
//   const sheet = ElementSheet.build(variant, { title, element, variantKey,
//     format: 'auto'|'A4'|'A3', orientation: 'auto'|'landscape'|'portrait',
//     scale: 'auto'|number (paper mm per element mm, e.g. 0.5 = 1:2), date });
//   ElementSheet.toSVG(sheet)   SVG text, sized in mm: prints true to scale
//   ElementSheet.toDXF(sheet)   DXF bytes (Uint8Array, code page ANSI_1251),
//                               element geometry 1:1 in mm (the
//                               sheet frame and annotations scaled to match)
//
// Sheet items are in paper mm, Y up, (0,0) = the sheet's bottom-left corner:
//   { kind: 'line', pts: [{x, y, bulge}], closed, style, layer? }
//   { kind: 'text', x, y, text, size, anchor: 'start'|'middle'|'end',
//     angle (degrees CCW), halo?, bold? }  (x, y = the text's vertical middle)
// line styles: part (milled contour), ref (not milled, for reference),
// hole, cs (counterbore), thin (dimension/extension lines), center
// (centre lines), frame, fill (arrowheads).
// ============================================================================
const ElementSheet = (() => {
  const FORMATS = { A4: [297, 210], A3: [420, 297] };
  // Standard drawing scales (GOST 2.302), largest first.
  const SCALES = [5, 4, 2.5, 2, 1, 1 / 2, 1 / 2.5, 1 / 4, 1 / 5, 1 / 10, 1 / 15, 1 / 20, 1 / 25, 1 / 50];

  const FRAME = { left: 20, right: 5, top: 5, bottom: 5 };
  const TITLE = { w: 130, h: 30 };
  const TABLE = { cols: [
    { key: 'n', title: 'Поз.', w: 10 },
    { key: 'type', title: 'Фигура', w: 26 },
    { key: 'size', title: 'Размеры', w: 33 },
    { key: 'x', title: 'X', w: 14 },
    { key: 'y', title: 'Y', w: 14 },
    { key: 'cut', title: 'Обработка', w: 38 },
  ], head: 7, row: 5.5 };
  const TABLE_W = TABLE.cols.reduce((s, c) => s + c.w, 0);
  const NOTE_LINE = 4.5;
  const TXT = 3.5;           // dimension text height
  const TXT_S = 2.5;         // table / small text
  const GAP = 4.6;           // min spacing between neighbouring ordinate texts
  // Space the annotations need around the part, paper mm.
  const MARGIN = { left: 26, bottom: 26, top: 14, right: 14 };
  const ARROW = { len: 3, w: 1 };

  // ---------- numbers and wording ----------
  function num(v){
    let r = Math.round(v * 100) / 100;
    if (Object.is(r, -0)) r = 0;
    return String(r).replace('.', ',');
  }
  function scaleText(s){
    return s >= 1 ? `${num(s)}:1` : `1:${num(1 / s)}`;
  }
  function today(){
    const d = new Date(), p = (n) => String(n).padStart(2, '0');
    return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()}`;
  }

  // How a layer is cut, in a few words ("выборка, снизу, гл. 3").
  function cutText(layerId){
    const layer = Layers.get(layerId);
    const m = layer && layer.machining;
    if (!m) return 'не фрезеруется';
    const side = m.side === 'top' ? 'сверху' : 'снизу';
    const kind = (m.millType === 'pocket' || m.millType === 'raster') ? 'выборка' : 'контур';
    if (m.depth === 0 && m.depthAnchor === 'top' && m.side !== 'top') return `${kind}, насквозь`;
    if (m.depthAnchor === 'center') return `${kind}, ${side}, гл. S/2${m.depth < 0 ? '−' : '+'}${num(Math.abs(m.depth))}`;
    if (m.depthAnchor === 'top' && m.side !== 'top') return `${kind}, ${side}, до ${num(m.depth)} от верха`;
    return `${kind}, ${side}, гл. ${num(m.depth)}`;
  }
  function depthOf(layerId){
    const m = (Layers.get(layerId) || {}).machining;
    return m && m.depthAnchor !== 'center' && !(m.depth === 0 && m.depthAnchor === 'top') ? m.depth : null;
  }

  function sizeText(s){
    switch (s.type) {
      case 'rect': return `${num(s.w)}×${num(s.h)}` + (s.r ? `, R${num(s.r)}` : '') + (s.angle ? `, ${num(s.angle)}°` : '');
      case 'circle': return `Ø${num(s.d)}`;
      case 'slot': return `${num(s.w)}×${num(s.d)}` + (s.angle ? `, ${num(s.angle)}°` : '');
      case 'path': {
        const b = Shapes.bounds([s]);
        if (!b) return '';
        const radii = [...new Set(s.verts.map((v, i) => {
          const q = s.verts[(i + 1) % s.verts.length], bu = v.bulge || 0;
          if (Math.abs(bu) < 1e-9) return null;
          return num(Math.hypot(q.x - v.x, q.y - v.y) * (1 + bu * bu) / (4 * Math.abs(bu)));
        }).filter(Boolean))];
        return `габ. ${num(b.maxX - b.minX)}×${num(b.maxY - b.minY)}` + (radii.length && radii.length <= 3 ? ', R' + radii.join(', R') : '');
      }
      default: return '';
    }
  }
  const TYPE_NAMES = { rect: 'Прямоугольник', circle: 'Окружность', slot: 'Паз', path: 'Контур', hole: 'Отверстие' };

  // Table rows: every non-hole shape gets a number; holes are grouped by
  // kind (their positions are on the ordinate dimensions).
  function tableRows(shapes){
    const rows = [], labels = new Map();
    let n = 0;
    shapes.forEach((s, i) => {
      if (s.type === 'hole') return;
      n++;
      labels.set(i, String(n));
      const centred = s.type !== 'path';
      rows.push({
        n: String(n), type: s.name || TYPE_NAMES[s.type] || s.type, size: sizeText(s),
        x: centred ? num(s.x) : '—', y: centred ? num(s.y) : '—', cut: cutText(s.layer),
      });
    });
    const kinds = [...new Set(shapes.filter(s => s.type === 'hole').map(s => s.kind))].sort();
    for (const kind of kinds) {
      const k = Holes.KINDS[kind];
      const list = shapes.filter(s => s.type === 'hole' && s.kind === kind);
      shapes.forEach((s, i) => { if (s.type === 'hole' && s.kind === kind) labels.set(i, kind); });
      const one = list.length === 1;
      const dh = k ? depthOf(k.holeLayer) : null, dc = k ? depthOf(k.csLayer) : null;
      rows.push({
        n: kind, type: `Отверстие ×${list.length}`,
        size: k ? `Ø${num(k.holeDia)}, зенк. Ø${num(k.csDia)}` : `вид ${kind}?`,
        x: one ? num(list[0].x) : '—', y: one ? num(list[0].y) : '—',
        cut: k ? (dh != null && dc != null ? `снизу, гл. ${num(dh)} / ${num(dc)}` : cutText(k.holeLayer)) : '',
      });
    }
    return { rows, labels };
  }

  // Ordinate values along one axis: the origin, the extremes and every
  // centred shape's centre, without duplicates.
  function ordinates(shapes, sb, axis){
    const vals = [0];
    if (sb) vals.push(axis === 'x' ? sb.minX : sb.minY, axis === 'x' ? sb.maxX : sb.maxY);
    for (const s of shapes) {
      if (s.type !== 'path') { vals.push(s[axis]); continue; }
      // A path's straight edges parallel to the other axis: along X the
      // vertical edges, along Y the horizontal ones (unless there are so
      // many that the dimensions would be unreadable: a traced outline).
      const own = [];
      s.verts.forEach((v, i) => {
        const q = s.verts[(i + 1) % s.verts.length];
        if (Math.abs(v.bulge || 0) > 1e-9) return;
        const other = axis === 'x' ? 'y' : 'x';
        if (Math.abs(v[axis] - q[axis]) < 1e-6 && Math.abs(v[other] - q[other]) > 1e-6) own.push(v[axis]);
      });
      if (new Set(own.map(v => v.toFixed(2))).size <= 12) vals.push(...own);
    }
    const out = [];
    for (const v of vals.map(v => Math.round(v * 100) / 100).sort((a, b) => a - b)) {
      if (!out.length || v - out[out.length - 1] > 0.005) out.push(v);
    }
    return out;
  }

  // Spreads sorted target positions apart so neighbours are >= gap apart,
  // moving each as little as possible (clusters centre on their targets).
  function spread(targets, gap){
    const blocks = [];
    for (const t of targets) {
      blocks.push({ sum: t, n: 1 });
      while (blocks.length > 1) {
        const b = blocks[blocks.length - 1], a = blocks[blocks.length - 2];
        const aStart = a.sum / a.n, bStart = b.sum / b.n;
        if (aStart + a.n * gap <= bStart + 1e-9) break;
        a.sum += b.sum - a.n * gap * b.n;
        a.n += b.n;
        blocks.pop();
      }
    }
    const out = [];
    for (const b of blocks) for (let i = 0; i < b.n; i++) out.push(b.sum / b.n + i * gap);
    return out;
  }

  // ---------- sheet layout ----------
  function layout(format, orientation, nRows, nNotes){
    let [W, H] = FORMATS[format];
    if (orientation === 'portrait') [W, H] = [H, W];
    const inner = { x0: FRAME.left, y0: FRAME.bottom, x1: W - FRAME.right, y1: H - FRAME.top };
    const tableH = TABLE.head + TABLE.row * nRows + nNotes * NOTE_LINE + 2;
    const sideBySide = inner.x1 - inner.x0 >= TITLE.w + TABLE_W + 5;
    const bandH = sideBySide ? Math.max(TITLE.h, tableH) : TITLE.h + tableH;
    const title = { x0: inner.x1 - TITLE.w, y0: inner.y0, x1: inner.x1, y1: inner.y0 + TITLE.h };
    const tableX = sideBySide ? inner.x0 : inner.x1 - TABLE_W;
    const tableTop = sideBySide ? inner.y0 + tableH : inner.y0 + TITLE.h + tableH;
    const area = { x0: inner.x0, y0: inner.y0 + bandH, x1: inner.x1, y1: inner.y1 };
    return { format, orientation, W, H, inner, title, tableX, tableTop, area };
  }

  function fitScale(L, bb){
    const w = L.area.x1 - L.area.x0 - MARGIN.left - MARGIN.right;
    const h = L.area.y1 - L.area.y0 - MARGIN.bottom - MARGIN.top;
    const bw = Math.max(bb.maxX - bb.minX, 1e-6), bh = Math.max(bb.maxY - bb.minY, 1e-6);
    return SCALES.find(s => bw * s <= w && bh * s <= h) || SCALES[SCALES.length - 1];
  }

  // ---------- building ----------
  function build(variant, opts = {}){
    const shapes = variant.shapes
      || (variant.parts || []).map(p => ({ type: 'path', verts: p.verts, layer: p.layer }));
    const parts = Shapes.toParts(shapes);
    const sb = Shapes.partsBounds(parts);   // the geometry
    const bb = sb                           // the geometry and the origin
      ? { minX: Math.min(sb.minX, 0), minY: Math.min(sb.minY, 0), maxX: Math.max(sb.maxX, 0), maxY: Math.max(sb.maxY, 0) }
      : { minX: -10, minY: -10, maxX: 10, maxY: 10 };
    const { rows, labels } = tableRows(shapes);
    const notes = [
      'Размеры в мм. Координаты — от точки (0,0) элемента, ось Y вверх.',
      'Вид со стороны, с которой элемент виден на столешнице.' + (rows.some(r => /S\/2/.test(r.cut)) ? ' S — толщина столешницы.' : ''),
    ];

    // format, orientation and scale
    const fmts = opts.format && opts.format !== 'auto' ? [opts.format] : ['A4', 'A3'];
    const ors = opts.orientation && opts.orientation !== 'auto' ? [opts.orientation] : ['landscape', 'portrait'];
    const cands = [];
    for (const f of fmts) for (const o of ors) {
      const L = layout(f, o, rows.length, notes.length);
      cands.push({ L, scale: fitScale(L, bb) });
    }
    let pick;
    if (typeof opts.scale === 'number' && opts.scale > 0) {
      pick = cands.find(c => c.scale >= opts.scale) || cands[cands.length - 1];
      pick = { L: pick.L, scale: opts.scale };
    } else {
      // The smallest sheet that reaches the best scale on offer (capped
      // at 1:1: a bigger sheet just to draw it enlarged isn't worth it).
      const target = Math.min(Math.max(...cands.map(c => c.scale)), 1);
      pick = cands.find(c => c.scale >= target - 1e-9);
    }
    const { L, scale: s } = pick;

    // Place the part: centred in the drawing area, inside the margins.
    const a = L.area;
    const cx = (a.x0 + MARGIN.left + a.x1 - MARGIN.right) / 2;
    const cy = (a.y0 + MARGIN.bottom + a.y1 - MARGIN.top) / 2;
    const origin = { x: cx - (bb.minX + bb.maxX) / 2 * s, y: cy - (bb.minY + bb.maxY) / 2 * s };
    const P = (x, y) => ({ x: origin.x + x * s, y: origin.y + y * s });
    const box = { x0: P(bb.minX, 0).x, x1: P(bb.maxX, 0).x, y0: P(0, bb.minY).y, y1: P(0, bb.maxY).y };

    const items = [];
    const line = (pts, style, closed = false, layer) => items.push({ kind: 'line', pts: pts.map(p => ({ x: p.x, y: p.y, bulge: p.bulge || 0 })), closed, style, layer });
    const seg = (x0, y0, x1, y1, style = 'thin') => line([{ x: x0, y: y0 }, { x: x1, y: y1 }], style);
    const text = (x, y, t, o = {}) => items.push({ kind: 'text', x, y, text: t, size: o.size || TXT, anchor: o.anchor || 'middle', angle: o.angle || 0, halo: !!o.halo, bold: !!o.bold });
    const arrow = (x, y, dx, dy) => line([
      { x, y },
      { x: x - dx * ARROW.len - dy * ARROW.w / 2, y: y - dy * ARROW.len + dx * ARROW.w / 2 },
      { x: x - dx * ARROW.len + dy * ARROW.w / 2, y: y - dy * ARROW.len - dx * ARROW.w / 2 },
    ], 'fill', true);

    // frame
    line([{ x: L.inner.x0, y: L.inner.y0 }, { x: L.inner.x1, y: L.inner.y0 }, { x: L.inner.x1, y: L.inner.y1 }, { x: L.inner.x0, y: L.inner.y1 }], 'frame', true);

    // geometry
    for (const part of parts) {
      const layer = Layers.get(part.layer);
      const isHole = /^HOLE_.*_CS$/.test(part.layer) ? 'cs' : /^HOLE_/.test(part.layer) ? 'hole' : null;
      const style = isHole || (layer && layer.machining ? 'part' : 'ref');
      line(part.verts.map(v => ({ ...P(v.x, v.y), bulge: v.bulge || 0 })), style, true, part.layer);
    }

    // centre lines of holes and circles
    for (const s0 of shapes) {
      if (s0.type !== 'hole' && s0.type !== 'circle') continue;
      const r = s0.type === 'hole' ? ((Holes.KINDS[s0.kind] || { csDia: 6 }).csDia / 2) : s0.d / 2;
      const c = P(s0.x, s0.y), e = r * s + 1.5;
      seg(c.x - e, c.y, c.x + e, c.y, 'center');
      seg(c.x, c.y - e, c.x, c.y + e, 'center');
    }

    // origin marker
    const o = P(0, 0);
    line([{ x: o.x - 1.2, y: o.y, bulge: 1 }, { x: o.x + 1.2, y: o.y, bulge: 1 }], 'thin', true);
    seg(o.x - 2.5, o.y, o.x + 2.5, o.y); seg(o.x, o.y - 2.5, o.x, o.y + 2.5);

    if (sb) {
      // ordinates along X, below the part
      const xs = ordinates(shapes, sb, 'x');
      const xt = spread(xs.map(v => P(v, 0).x), GAP);
      xs.forEach((v, i) => {
        const px = P(v, 0).x, tx = xt[i];
        line([{ x: px, y: box.y0 - 1.5 }, { x: px, y: box.y0 - 5 }, { x: tx, y: box.y0 - 8 }, { x: tx, y: box.y0 - 9 }], 'thin');
        text(tx, box.y0 - 10, num(v), { anchor: 'end', angle: 90 });
      });
      // ordinates along Y, left of the part
      const ys = ordinates(shapes, sb, 'y');
      const yt = spread(ys.map(v => P(0, v).y), GAP);
      ys.forEach((v, i) => {
        const py = P(0, v).y, ty = yt[i];
        line([{ x: box.x0 - 1.5, y: py }, { x: box.x0 - 5, y: py }, { x: box.x0 - 8, y: ty }, { x: box.x0 - 9, y: ty }], 'thin');
        text(box.x0 - 10, ty, num(v), { anchor: 'end' });
      });

      // overall width above, overall height to the right
      const g0 = P(sb.minX, sb.minY), g1 = P(sb.maxX, sb.maxY);
      const dy = box.y1 + 7;
      seg(g0.x, g1.y + 1.5, g0.x, dy + 1.5); seg(g1.x, g1.y + 1.5, g1.x, dy + 1.5);
      seg(g0.x, dy, g1.x, dy);
      arrow(g0.x, dy, -1, 0); arrow(g1.x, dy, 1, 0);
      text((g0.x + g1.x) / 2, dy + 2.6, num(sb.maxX - sb.minX));
      const dx = box.x1 + 7;
      seg(g1.x + 1.5, g0.y, dx + 1.5, g0.y); seg(g1.x + 1.5, g1.y, dx + 1.5, g1.y);
      seg(dx, g0.y, dx, g1.y);
      arrow(dx, g0.y, 0, -1); arrow(dx, g1.y, 0, 1);
      text(dx - 2.6, (g0.y + g1.y) / 2, num(sb.maxY - sb.minY), { angle: 90 });
    } else {
      text((a.x0 + a.x1) / 2, (a.y0 + a.y1) / 2 + 8, 'Нет геометрии', { size: 5 });
    }

    // position labels: numbers on shapes, the kind letter next to holes.
    // A shape's number goes to the point inside it farthest from every
    // line of the drawing (and from the labels placed before it).
    const segs = [];
    for (const part of parts) {
      const pts = Geo.tessellateContour(part.verts, 64, true).map(v => P(v.x, v.y));
      pts.forEach((p, i) => segs.push([p, pts[(i + 1) % pts.length]]));
    }
    { const o0 = P(0, 0); segs.push([{ x: o0.x - 2.5, y: o0.y }, { x: o0.x + 2.5, y: o0.y }], [{ x: o0.x, y: o0.y - 2.5 }, { x: o0.x, y: o0.y + 2.5 }]); }
    const placed = [];
    // Smaller shapes inside a bigger one: its label goes beside them.
    const polyOf = (shape) => Geo.tessellateContour(Shapes.shapeToParts(shape)[0].verts, 64, true).map(v => P(v.x, v.y));
    const areaOf = (poly) => Math.abs(poly.reduce((a, p, i) => { const q = poly[(i + 1) % poly.length]; return a + p.x * q.y - q.x * p.y; }, 0) / 2);
    const regions = shapes.filter(x => x.type !== 'hole').map(x => { const poly = polyOf(x); return { shape: x, poly, area: areaOf(poly) }; });
    const segDist = (p, [u, v]) => {
      const dx = v.x - u.x, dy = v.y - u.y, l2 = dx * dx + dy * dy;
      const t = l2 ? Math.max(0, Math.min(1, ((p.x - u.x) * dx + (p.y - u.y) * dy) / l2)) : 0;
      return Math.hypot(p.x - u.x - t * dx, p.y - u.y - t * dy);
    };
    const inside = (p, poly) => {
      let c = false;
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const a = poly[i], b = poly[j];
        if ((a.y > p.y) !== (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) c = !c;
      }
      return c;
    };
    function labelSpot(shape){
      const own = regions.find(r => r.shape === shape);
      const poly = own.poly;
      const smaller = regions.filter(r => r !== own && r.area < own.area);
      const b = Shapes.bounds([shape]);
      const lo = P(b.minX, b.minY), hi = P(b.maxX, b.maxY);
      let best = null, bestScore = -Infinity;
      const N = 24;
      for (let i = 0; i <= N; i++) for (let j = 0; j <= N; j++) {
        const p = { x: lo.x + (hi.x - lo.x) * i / N, y: lo.y + (hi.y - lo.y) * j / N };
        if (!inside(p, poly) || smaller.some(r => inside(p, r.poly))) continue;
        let d = Infinity;
        for (const sg of segs) d = Math.min(d, segDist(p, sg));
        for (const q of placed) d = Math.min(d, Math.hypot(p.x - q.x, p.y - q.y) - 2);
        // prefer the middle a little when the clearance is about the same
        const score = Math.min(d, 6) - 0.02 * Math.hypot(p.x - (lo.x + hi.x) / 2, p.y - (lo.y + hi.y) / 2);
        if (score > bestScore) { bestScore = score; best = p; }
      }
      return best || P((b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2);
    }
    shapes.forEach((s0, i) => {
      const lab = labels.get(i);
      if (!lab) return;
      if (s0.type === 'hole') {
        const r = (Holes.KINDS[s0.kind] || { csDia: 6 }).csDia / 2 * s;
        const c = P(s0.x, s0.y);
        text(c.x + r * 0.75 + 1.2, c.y + r * 0.75 + 1.6, lab, { size: TXT_S + 0.5, anchor: 'start', halo: true });
        return;
      }
      const c = labelSpot(s0);
      placed.push(c);
      text(c.x, c.y, lab, { size: TXT_S + 0.5, halo: true, bold: true });
    });

    // table of shapes (+ notes above it)
    let ty = L.tableTop;
    for (const n of notes) { text(L.tableX + 1.5, ty - NOTE_LINE / 2, n, { size: TXT_S, anchor: 'start' }); ty -= NOTE_LINE; }
    ty -= 2;
    const tTop = ty, tBot = ty - TABLE.head - TABLE.row * rows.length, tx0 = L.tableX, tx1 = tx0 + TABLE_W;
    line([{ x: tx0, y: tBot }, { x: tx1, y: tBot }, { x: tx1, y: tTop }, { x: tx0, y: tTop }], 'frame', true);
    let x = tx0;
    for (const col of TABLE.cols) {
      if (x > tx0) seg(x, tBot, x, tTop, 'frame');
      text(x + col.w / 2, tTop - TABLE.head / 2, col.title, { size: TXT_S });
      rows.forEach((r, i) => text(x + (col.key === 'type' || col.key === 'cut' || col.key === 'size' ? 1.2 : col.w / 2),
        tTop - TABLE.head - TABLE.row * (i + 0.5), r[col.key],
        { size: TXT_S, anchor: col.key === 'type' || col.key === 'cut' || col.key === 'size' ? 'start' : 'middle' }));
      x += col.w;
    }
    seg(tx0, tTop - TABLE.head, tx1, tTop - TABLE.head, 'frame');
    for (let i = 1; i < rows.length; i++) seg(tx0, tTop - TABLE.head - TABLE.row * i, tx1, tTop - TABLE.head - TABLE.row * i);

    // title block
    const T = L.title, rowH = TITLE.h / 4, split = T.x0 + 90, mid = split + 20;
    line([{ x: T.x0, y: T.y0 }, { x: T.x1, y: T.y0 }, { x: T.x1, y: T.y1 }, { x: T.x0, y: T.y1 }], 'frame', true);
    seg(split, T.y0, split, T.y1, 'frame');
    seg(mid, T.y0, mid, T.y1);
    for (let i = 1; i < 4; i++) seg(i === 3 ? T.x0 : split, T.y0 + rowH * i, T.x1, T.y0 + rowH * i, i === 3 ? 'frame' : 'thin');
    const rowY = (i) => T.y1 - rowH * (i + 0.5);
    const supplier = [variant.supplierSku, variant.supplierMark].filter(Boolean).join(' · ');
    const left = [
      [variant.label || opts.variantKey || '', { size: 4.5, bold: true }],
      [`Артикул: ${variant.sku || '—'}`, {}],
      [`Поставщик: ${supplier || '—'}`, {}],
      [`Элемент: ${opts.element || '—'} / ${opts.variantKey || '—'}`, {}],
    ];
    left.forEach(([t, o], i) => text(T.x0 + 2, rowY(i), t, { size: TXT_S + 0.5, anchor: 'start', ...o }));
    const right = [['Масштаб', scaleText(s)], ['Формат', L.format], ['Дата', opts.date || today()], ['Лист', '1']];
    right.forEach(([k, v], i) => {
      text(split + 10, rowY(i), k, { size: TXT_S });
      text(mid + 10, rowY(i), v, { size: TXT_S + 0.5 });
    });

    return {
      paper: { w: L.W, h: L.H, format: L.format, orientation: L.orientation },
      scale: s, scaleText: scaleText(s), origin, items,
    };
  }

  // ---------- SVG ----------
  const STYLES = {
    part: 'stroke-width="0.5"',
    ref: 'stroke-width="0.25" stroke-dasharray="3 1.5"',
    hole: 'stroke-width="0.4"',
    cs: 'stroke-width="0.25"',
    thin: 'stroke-width="0.18"',
    center: 'stroke-width="0.18" stroke-dasharray="5 1.2 0.8 1.2"',
    frame: 'stroke-width="0.6"',
    fill: 'stroke="none" fill="#000"',
  };
  const f = (v) => String(Math.round(v * 1000) / 1000);
  const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  function pathData(pts, closed){
    let d = `M${f(pts[0].x)} ${f(pts[0].y)}`;
    const n = pts.length, segs = closed ? n : n - 1;
    for (let i = 0; i < segs; i++) {
      const p = pts[i], q = pts[(i + 1) % n], b = p.bulge || 0;
      if (Math.abs(b) < 1e-9) { d += ` L${f(q.x)} ${f(q.y)}`; continue; }
      const chord = Math.hypot(q.x - p.x, q.y - p.y);
      const r = chord * (1 + b * b) / (4 * Math.abs(b));
      d += ` A${f(r)} ${f(r)} 0 ${Math.abs(b) > 1 ? 1 : 0} ${b > 0 ? 1 : 0} ${f(q.x)} ${f(q.y)}`;
    }
    return d + (closed ? ' Z' : '');
  }

  function toSVG(sheet){
    const { w, h } = sheet.paper;
    const out = [
      `<svg xmlns="http://www.w3.org/2000/svg" width="${w}mm" height="${h}mm" viewBox="0 0 ${w} ${h}">`,
      `<rect width="${w}" height="${h}" fill="#fff"/>`,
      // Lines in paper coordinates with Y up: one flip for the whole group
      // (arc sweep flags follow the bulge sign in these coordinates).
      `<g transform="matrix(1 0 0 -1 0 ${h})" fill="none" stroke="#000" stroke-linecap="round" stroke-linejoin="round">`,
    ];
    for (const it of sheet.items) {
      if (it.kind !== 'line') continue;
      out.push(`<path d="${pathData(it.pts, it.closed)}" ${STYLES[it.style] || STYLES.thin}/>`);
    }
    out.push('</g>');
    out.push(`<g font-family="Arial, Helvetica, sans-serif" fill="#000">`);
    for (const it of sheet.items) {
      if (it.kind !== 'text' || it.text === '') continue;
      const x = f(it.x), y = f(h - it.y);
      const attrs = [`x="${x}"`, `y="${y}"`, `font-size="${it.size}"`, `text-anchor="${it.anchor}"`, 'dominant-baseline="central"'];
      if (it.angle) attrs.push(`transform="rotate(${f(-it.angle)} ${x} ${y})"`);
      if (it.bold) attrs.push('font-weight="bold"');
      if (it.halo) attrs.push('stroke="#fff" stroke-width="0.8" paint-order="stroke"');
      out.push(`<text ${attrs.join(' ')}>${esc(it.text)}</text>`);
    }
    out.push('</g>', '</svg>');
    return out.join('\n') + '\n';
  }

  // ---------- DXF ----------
  // Model space, element mm 1:1: geometry on its own layers, the sheet
  // (frame, dimensions, table) on DIMENSIONS, scaled by 1/scale so it
  // frames the geometry exactly as on paper.
  function toDXF(sheet){
    const { scale: s, origin } = sheet;
    const M = (p) => ({ x: (p.x - origin.x) / s, y: (p.y - origin.y) / s, bulge: p.bulge || 0 });
    const entries = [], texts = [];
    for (const it of sheet.items) {
      if (it.kind === 'line') {
        entries.push({ contour: it.pts.map(M), layer: it.layer || 'DIMENSIONS', closed: it.closed });
      } else if (it.text !== '') {
        const p = M(it);
        texts.push({ x: p.x, y: p.y, text: it.text, angle: it.angle * Math.PI / 180, height: +(it.size / s).toFixed(4),
          align: it.anchor === 'start' ? 'left' : it.anchor === 'end' ? 'right' : 'center' });
      }
    }
    // cp1251 bytes, ready to save (see ExportDXF on R12 and Cyrillic)
    return ExportDXF.toBytes(ExportDXF.build(entries, texts, { cyrillic: true }));
  }

  return { build, toSVG, toDXF, FORMATS, SCALES, scaleText, cutText };
})();
