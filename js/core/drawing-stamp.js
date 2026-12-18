// ============================================================================
// DrawingStamp — what a project's drawing was when it was saved. A project
// file holds only what the user entered; the geometry of the parts and the
// positions left blank come from the app, so an old project opens with
// today's parts. The stamp, saved in the file as `drawn`, lets the app say
// what is different now (it never changes the drawing):
//
//   drawn: { at: <ISO date>, items: { 'pults:0': '<contour>;<contour>...' } }
//
// One item per form row that drew something milled (the `source` of a
// contour, see Elements), its cable channel apart ('pults:0~channel'). A
// contour is 'minX,minY,maxX,maxY,area,depth': box in mm, area in mm2, depth
// as side + anchor + mm of its layer ('b7.5'), '' where unknown. `partial`
// marks a stamp that doesn't list everything: only what it has is compared.
// Outlines of the parts themselves (not milled) are left out.
//
// compare() must be given the drawing of the file exactly as loaded: then
// every difference comes from the app, not from the user's edits.
// Pure functions, no DOM.
// ============================================================================
const DrawingStamp = (() => {
  const REFERENCE = new Set(['PHYSICAL', 'PHYSICAL_BELOW', 'OUTLET_BLOCK_TOP', 'DIMENSIONS']);
  const TOLERANCE = 0.05; // mm
  const round = (v, k) => Math.round(v * k) / k + 0;

  // Exact box and area of a closed contour with bulge arcs.
  /** @param {Contour} contour @returns {number[]} */
  function measure(contour){
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, area = 0;
    const take = (x, y) => { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); };
    contour.forEach((a, i) => {
      const b = contour[(i + 1) % contour.length], k = a.bulge || 0;
      take(a.x, a.y);
      area += (a.x * b.y - b.x * a.y) / 2;
      const dx = b.x - a.x, dy = b.y - a.y, chord = Math.hypot(dx, dy);
      if (!k || chord < 1e-9) return;
      const angle = 4 * Math.atan(k), r = chord * (1 + k * k) / (4 * Math.abs(k));
      area += r * r * (angle - Math.sin(angle)) / 2;
      const off = (1 - k * k) / (4 * k);
      const cx = (a.x + b.x) / 2 - dy * off, cy = (a.y + b.y) / 2 + dx * off;
      const from = Math.atan2(a.y - cy, a.x - cx);
      for (let q = 0; q < 4; q++) { // the arc's extreme points
        const turn = ((q * Math.PI / 2 - from) * Math.sign(k) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI);
        if (turn < Math.abs(angle)) take(cx + r * Math.round(Math.cos(q * Math.PI / 2)), cy + r * Math.round(Math.sin(q * Math.PI / 2)));
      }
    });
    return [minX, minY, maxX, maxY].map(v => round(v, 100)).concat(round(Math.abs(area), 10));
  }

  const itemText = (contours) => contours
    .map(({ contour, depth }) => measure(contour).join(',') + ',' + (depth || '')).sort().join(';');

  function depthOf(layer){
    const m = (Layers.get(layer) || {}).machining;
    return m && m.depth != null ? `${(m.side || 'bottom')[0]}${m.depthAnchor ? m.depthAnchor[0] : ''}${m.depth}` : '';
  }

  // Everything milled, CNC-only layers included: entries of Drawing.build(p, true).
  /** @param {Entry[]} entries */
  function of(entries, at = new Date().toISOString()){
    const groups = {};
    for (const { contour, layer, source } of entries) {
      if (!source || REFERENCE.has(layer)) continue;
      const id = (source.index != null ? `${source.key}:${source.index}` : source.key) + (/^CABLE_CHANNEL/.test(layer) ? '~channel' : '');
      (groups[id] = groups[id] || []).push({ contour, depth: depthOf(layer) });
    }
    return { at, items: Object.fromEntries(Object.entries(groups).map(([id, list]) => [id, itemText(list)])) };
  }

  const parse = (text) => String(text || '').split(';').filter(Boolean).map(s => {
    const f = s.split(',');
    return { box: f.slice(0, 4).map(Number), area: Number(f[4]), depth: f[5] || '' };
  });
  const sameShape = (a, b, dx = 0, dy = 0) =>
    a.box.every((v, i) => Math.abs(v + (i % 2 ? dy : dx) - b.box[i]) <= TOLERANCE) && Math.abs(a.area - b.area) <= Math.max(1, a.area * 0.002);
  // Pairs the contours of two lists that are the same, moved by dx, dy.
  function match(a, b, dx, dy){
    const rest = [...b], pairs = [], left = [];
    for (const x of a) {
      let i = rest.findIndex(y => sameShape(x, y, dx, dy) && x.depth === y.depth);
      if (i < 0) i = rest.findIndex(y => sameShape(x, y, dx, dy));
      if (i < 0) left.push(x); else pairs.push([x, rest.splice(i, 1)[0]]);
    }
    return { pairs, left, rest };
  }
  const mm = (v) => String(round(v, 10)).replace('.', ',').replace('-', '−');

  // What is different in one item, in words, or null.
  function describe(was, now){
    const a = parse(was), b = parse(now);
    if (!a.length) return 'раньше не фрезеровалось';
    if (!b.length) return 'больше не фрезеруется';
    const same = match(a, b, 0, 0);
    if (!same.left.length && !same.rest.length) {
      return same.pairs.some(([x, y]) => x.depth && y.depth && x.depth !== y.depth) ? 'другая глубина фрезеровки' : null;
    }
    const corner = (list) => [0, 1].map(i => Math.min(...list.map(c => c.box[i])));
    const [ax, ay] = corner(a), [bx, by] = corner(b);
    const moved = match(a, b, bx - ax, by - ay);
    if (!moved.left.length && !moved.rest.length) return `сдвиг на ${mm(bx - ax)} мм по X и ${mm(by - ay)} мм по Y`;
    if (a.length !== b.length) return `другие контуры: было ${a.length}, стало ${b.length}`;
    return `изменилось контуров: ${same.left.length} из ${a.length}`;
  }

  // [{ source: { key, index? }, channel, text }] — what differs between a saved stamp
  // and the drawing the same project gives now.
  function compare(saved, now){
    if (!saved || !saved.items || !now) return [];
    const ids = Object.keys(saved.items);
    if (!saved.partial) for (const id of Object.keys(now.items)) if (!ids.includes(id)) ids.push(id);
    const out = [];
    for (const id of ids) {
      const text = describe(saved.items[id], now.items[id]);
      if (!text) continue;
      const [row, channel] = id.split('~'), [key, index] = row.split(':');
      out.push({ source: index != null ? { key, index: Number(index) } : { key }, channel: !!channel, text });
    }
    return out;
  }

  return { of, compare, itemText, REFERENCE: [...REFERENCE] };
})();
