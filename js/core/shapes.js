// ============================================================================
// Shapes — the geometry vocabulary of an element variant. A variant lists
// its geometry as `shapes`, each one of a few primitives that know their
// own size (so the editor can edit "width 110" and the element drawing can
// dimension it), and `Shapes.toParts` expands them into the plain
// `parts: [{ verts, layer }]` contours the rest of the app consumes
// (preview, DXF/SVG/PNG, G-code, cable channels). Coordinates are mm in
// the element's own local space, Y up, like everywhere else.
//
//   { type: 'rect',   x, y, w, h, r?, angle?, layer }  x,y = centre;
//                       r = corner radius; angle = degrees CCW about centre
//   { type: 'circle', x, y, d, layer }
//   { type: 'slot',   x, y, w, d, angle?, layer }      w = overall length,
//                       d = width (= end diameter); along X before angle
//   { type: 'hole',   x, y, kind }                     mounting hole: hole +
//                       counterbore, sizes AND layers come from
//                       Holes.KINDS[kind] (js/core/holes.js)
//   { type: 'path',   verts: [{x, y, bulge}], layer }  anything else, e.g.
//                       traced outlines (see Geo for what bulge means)
//
// Any shape may carry `name` (shown in the editor and on the drawing).
// Every primitive expands to a closed CCW loop.
// ============================================================================
const Shapes = (() => {
  const QUARTER = Math.tan(Math.PI / 8); // bulge of a 90 degree arc

  const TYPES = ['rect', 'circle', 'slot', 'hole', 'path'];

  function rotateAbout(verts, angle, x, y){
    return angle ? Geo.rotate(verts, angle, { x, y }) : verts;
  }

  function rectVerts({ x, y, w, h, r = 0, angle = 0 }){
    const x0 = x - w / 2, x1 = x + w / 2, y0 = y - h / 2, y1 = y + h / 2;
    let verts;
    if (r > 0) {
      const rr = Math.min(r, w / 2, h / 2);
      verts = [
        { x: x0 + rr, y: y0, bulge: 0 }, { x: x1 - rr, y: y0, bulge: QUARTER },
        { x: x1, y: y0 + rr, bulge: 0 }, { x: x1, y: y1 - rr, bulge: QUARTER },
        { x: x1 - rr, y: y1, bulge: 0 }, { x: x0 + rr, y: y1, bulge: QUARTER },
        { x: x0, y: y1 - rr, bulge: 0 }, { x: x0, y: y0 + rr, bulge: QUARTER },
      ];
    } else {
      verts = [
        { x: x0, y: y0, bulge: 0 }, { x: x1, y: y0, bulge: 0 },
        { x: x1, y: y1, bulge: 0 }, { x: x0, y: y1, bulge: 0 },
      ];
    }
    return rotateAbout(verts, angle, x, y);
  }

  function circleVerts({ x, y, d }){
    const r = d / 2;
    return [{ x: x - r, y, bulge: 1 }, { x: x + r, y, bulge: 1 }];
  }

  function slotVerts({ x, y, w, d, angle = 0 }){
    const r = d / 2, half = Math.max(w / 2 - r, 0);
    const verts = [
      { x: x - half, y: y - r, bulge: 0 }, { x: x + half, y: y - r, bulge: 1 },
      { x: x + half, y: y + r, bulge: 0 }, { x: x - half, y: y + r, bulge: 1 },
    ];
    return rotateAbout(verts, angle, x, y);
  }

  // One shape -> its parts ([{verts, layer}]). A hole yields two parts.
  function shapeToParts(s){
    switch (s.type) {
      case 'rect':   return [{ verts: rectVerts(s), layer: s.layer }];
      case 'circle': return [{ verts: circleVerts(s), layer: s.layer }];
      case 'slot':   return [{ verts: slotVerts(s), layer: s.layer }];
      case 'hole':   return Holes.at(s.x, s.y, s.kind);
      case 'path':   return [{ verts: s.verts.map(v => ({ x: v.x, y: v.y, bulge: v.bulge || 0 })), layer: s.layer }];
      default: throw new Error(`Shapes: unknown shape type "${s.type}"`);
    }
  }

  function toParts(shapes){
    return shapes.flatMap(shapeToParts);
  }

  // Any primitive as an editable path (a hole has two contours, so it
  // can't be one path: it's returned unchanged).
  function toPath(s){
    if (s.type === 'path' || s.type === 'hole') return s;
    const [part] = shapeToParts(s);
    const out = { type: 'path', verts: part.verts, layer: part.layer };
    if (s.name) out.name = s.name;
    return out;
  }

  // Bounding box of a set of parts or shapes, arcs included.
  function partsBounds(parts){
    let b = null;
    for (const { verts } of parts) {
      for (const p of Geo.tessellateContour(verts, 72)) {
        if (!b) b = { minX: p.x, minY: p.y, maxX: p.x, maxY: p.y };
        else {
          b.minX = Math.min(b.minX, p.x); b.maxX = Math.max(b.maxX, p.x);
          b.minY = Math.min(b.minY, p.y); b.maxY = Math.max(b.maxY, p.y);
        }
      }
    }
    return b;
  }
  const bounds = (shapes) => partsBounds(toParts(shapes));

  // Layers a shape draws on (a hole's come from its kind).
  function layersOf(s){
    if (s.type !== 'hole') return [s.layer];
    const k = Holes.KINDS[s.kind];
    return k ? [k.holeLayer, k.csLayer] : [];
  }

  return { TYPES, QUARTER, toParts, shapeToParts, toPath, bounds, partsBounds, layersOf };
})();
