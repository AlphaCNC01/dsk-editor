// ============================================================================
// Dimensions — draws linear dimension lines (extension lines, a dimension
// line, arrowheads and a text label) for the tabletop's overall width/height
// and for every configurable measurement (notches, underframe insets, each
// embeddable element's anchor-relative position). Built from the same
// plain-line contour primitives as everything else in this app (open,
// non-filled contours on the DIMENSIONS layer) rather than DXF's native
// DIMENSION entity — R12 doesn't support DIMENSION at all.
//
// Layout. Every dimension is first described as a request (what it
// measures), then placed by one engine that tries candidate positions and
// keeps the one with the lowest penalty:
//   - outer dimensions sit outside the tabletop in rows on one side
//     (bottom/top/left/right), nearest row first, the overall size last
//     and beyond every other row. Elements that sit ON an edge (a pult,
//     a cable pocket at the edge) are dimensioned along that edge out
//     there, like a chain dimension on a workshop drawing;
//   - inner dimensions (elements inside the tabletop, underframe inset,
//     notch internals) may slide sideways from their preferred line and
//     put the label on either side of it.
// The penalty counts what a reader would trip over: the label lying on
// drawn geometry (contours, holes) or on another dimension's lines or
// label or on another element's footprint (it would read as that
// element's size), the dimension line running along or across geometry,
// two dimension lines too close in parallel — plus a small cost for
// straying from the preferred spot, so a free drawing looks as before.
// The label always sits centered over its dimension line, even when it is
// wider than the span; a span too short for both arrows gets them outside.
// Candidates are cheap descriptors scored lazily, best-preference first,
// against a grid index of the geometry: ~5-25 ms for a full drawing.
// ============================================================================
const Dimensions = (() => {
  const EXT_GAP = 4;          // gap between the dimensioned feature and where its extension line starts
  const EXT_OVERSHOOT = 4;    // how far the extension line extends past the dimension line itself
  const ARROW_LEN = 16;       // arrowhead tip to tail, along the dimension line
  const ARROW_WIDTH = 6;
  const TEXT_GAP = 18;        // dimension line -> label's geometric CENTER (dominant-baseline="central" in SVG, group 73 in DXF)
  const TEXT_H = 21;          // label height, mm — same as ExportSVG/ExportDXF (the preview's CSS uses 20)
  const CHAR_W = 0.62 * TEXT_H; // monospace bold advance per character, a slight overestimate on purpose
  const TEXT_PAD = 3;         // clearance kept around a label

  const OUTER_GAP = 30;       // first outer row: distance from the drawing's extent on that side
  const ROW_STEP = 36;        // between outer rows: one line plus its label, with air
  const MAX_ROWS = 12;

  const INNER_RANGE = 220;    // how far an inner dimension line may slide from its preferred spot
  const INNER_STEP = 10;
  const INNER_MARGIN = 8;     // inner dimension lines stay this far inside the tabletop
  const PARALLEL_MIN = 16;    // two parallel dimension lines closer than this (and overlapping) clash

  // Penalty weights (see the header comment).
  const W_TEXT_TEXT = 1e5;         // labels overlapping: never acceptable if anything else exists
  const W_TEXT_DIMLINE = 40;       // per mm of a dimension/extension line inside a label
  const W_TEXT_GEOM = 10;          // per mm of drawn geometry inside a label
  const W_TEXT_FOREIGN = 400;      // label on (or right next to) another element's footprint: reads as that element's size
  const W_LINE_FOREIGN = 300;      // dimension line over or right next to another element's footprint
  const FOREIGN_CLEAR = 12;        // how close to another element's footprint counts as "right next to"
  const W_TEXT_OUTSIDE = 2500;     // inner label sticking out of the tabletop: only when nothing inside is free
  const W_PARALLEL = 5000;         // two parallel dimension lines on top of each other
  const W_DIM_CROSS = 40;          // per crossing of two dimension lines
  const W_LINE_GEOM_CROSS = 12;    // per crossing of a dimension line with drawn geometry
  const W_LINE_GEOM_ALONG = 4;     // per mm a dimension line runs along drawn geometry
  const W_SHIFT = 0.4;             // per mm an inner line strays from its preferred spot
  const W_ROW = 150;               // per outer row further out
  const W_INNER_FALLBACK = 600;    // an element's dimension inside the tabletop instead of in the rows outside
  const EXT_REACH_MAX = 350;       // an element further than this from the edge keeps its dimension by itself

  // Callout (an element's name with an arrow to it).
  const CALLOUT_SHELF = 15;        // horizontal stretch of the leader next to the text
  const CALLOUT_RISES = [40, 55, 70, 90, 120, 150]; // how far the text may be from the element
  const W_CALLOUT_OFF_CENTER = 0.3; // per mm the arrow is away from the element's middle
  const W_CALLOUT_ON_DIM = 10;      // per mm of a dimension's lines right next to the arrow

  function formatMm(len){
    const rounded = Math.round(len * 10) / 10;
    return (Number.isInteger(rounded) ? rounded : rounded.toFixed(1)) + ' мм';
  }
  const textWidth = (s) => s.length * CHAR_W;

  // --------------------------------------------------------------------------
  // Small geometry helpers. Segments are {x1,y1,x2,y2}; rects {minX,minY,maxX,maxY}.

  // Length of a segment inside a rect (Liang–Barsky clipping).
  function clipLen(s, r){
    let t0 = 0, t1 = 1;
    const dx = s.x2 - s.x1, dy = s.y2 - s.y1;
    const p = [-dx, dx, -dy, dy];
    const q = [s.x1 - r.minX, r.maxX - s.x1, s.y1 - r.minY, r.maxY - s.y1];
    for (let i = 0; i < 4; i++){
      if (p[i] === 0) { if (q[i] < 0) return 0; continue; }
      const t = q[i] / p[i];
      if (p[i] < 0) { if (t > t1) return 0; if (t > t0) t0 = t; }
      else { if (t < t0) return 0; if (t < t1) t1 = t; }
    }
    return (t1 - t0) * Math.hypot(dx, dy);
  }
  const rectsOverlap = (a, b) => a.minX < b.maxX && a.maxX > b.minX && a.minY < b.maxY && a.maxY > b.minY;
  function segBox(s){
    return { minX: Math.min(s.x1, s.x2), minY: Math.min(s.y1, s.y2), maxX: Math.max(s.x1, s.x2), maxY: Math.max(s.y1, s.y2) };
  }
  function segsCross(a, b){
    const o = (ax, ay, bx, by, cx, cy) => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    const d1 = o(b.x1, b.y1, b.x2, b.y2, a.x1, a.y1), d2 = o(b.x1, b.y1, b.x2, b.y2, a.x2, a.y2);
    const d3 = o(a.x1, a.y1, a.x2, a.y2, b.x1, b.y1), d4 = o(a.x1, a.y1, a.x2, a.y2, b.x2, b.y2);
    return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
  }

  // axis 'h': u = x (along the dimension), w = y (across it); axis 'v' the other way round.
  const xy = (axis, u, w) => axis === 'h' ? { x: u, y: w } : { x: w, y: u };
  const uOf = (axis, p) => axis === 'h' ? p.x : p.y;
  const wOf = (axis, p) => axis === 'h' ? p.y : p.x;
  function seg(axis, u1, w1, u2, w2){
    const a = xy(axis, u1, w1), b = xy(axis, u2, w2);
    return { x1: a.x, y1: a.y, x2: b.x, y2: b.y };
  }

  // Drawn geometry as straight segments (arcs and holes tessellated), with
  // bounding boxes, bucketed into a uniform grid so a query only looks at
  // the segments near its rect — the layout tries thousands of candidates
  // against thousands of segments, which is far too slow brute-force.
  const CELL = 40;
  function geometryIndex(entries){
    const segs = geometrySegments(entries);
    const cells = new Map();
    const key = (i, j) => i * 100003 + j;
    for (const s of segs){
      for (let i = Math.floor(s.box.minX / CELL); i <= Math.floor(s.box.maxX / CELL); i++)
        for (let j = Math.floor(s.box.minY / CELL); j <= Math.floor(s.box.maxY / CELL); j++){
          const k = key(i, j);
          let list = cells.get(k);
          if (!list) cells.set(k, list = []);
          list.push(s);
        }
    }
    let stamp = 0;
    return {
      segs,
      // Calls fn once for each segment whose box overlaps rect r.
      query(r, fn){
        stamp++;
        for (let i = Math.floor(r.minX / CELL); i <= Math.floor(r.maxX / CELL); i++)
          for (let j = Math.floor(r.minY / CELL); j <= Math.floor(r.maxY / CELL); j++){
            const list = cells.get(key(i, j));
            if (!list) continue;
            for (const s of list){
              if (s.stamp === stamp) continue;
              s.stamp = stamp;
              if (rectsOverlap(s.box, r)) fn(s);
            }
          }
      },
    };
  }
  function geometrySegments(entries){
    const out = [];
    for (const e of entries){
      if (e.layer === 'DIMENSIONS' || !e.contour || e.contour.length < 2) continue;
      const closed = e.closed !== false;
      const pts = Geo.tessellateContour(e.contour, 24, closed);
      const n = closed ? pts.length : pts.length - 1;
      for (let i = 0; i < n; i++){
        const a = pts[i], b = pts[(i + 1) % pts.length];
        const s = { x1: a.x, y1: a.y, x2: b.x, y2: b.y };
        s.box = segBox(s);
        out.push(s);
      }
    }
    return out;
  }

  // --------------------------------------------------------------------------
  // One candidate placement of a request at dimension-line position L
  // (across coordinate), label centered on side `textSide` (+1/-1 across).
  function candidate(req, L, textSide){
    const { axis, a, b, features, label } = req;
    const len = b - a;
    const tw = textWidth(label);
    const short = len < 2 * ARROW_LEN + 6;
    const arrowOut = short ? ARROW_LEN + 4 : 0; // arrows outside the span on a short dimension

    const lineA = a - arrowOut, lineB = b + arrowOut;
    const tu = (a + b) / 2;
    const tw0 = L + textSide * TEXT_GAP;

    const textRect = axis === 'h'
      ? { minX: tu - tw / 2 - TEXT_PAD, maxX: tu + tw / 2 + TEXT_PAD, minY: tw0 - TEXT_H / 2 - TEXT_PAD, maxY: tw0 + TEXT_H / 2 + TEXT_PAD }
      : { minX: tw0 - TEXT_H / 2 - TEXT_PAD, maxX: tw0 + TEXT_H / 2 + TEXT_PAD, minY: tu - tw / 2 - TEXT_PAD, maxY: tu + tw / 2 + TEXT_PAD };

    const dimLine = seg(axis, lineA, L, lineB, L);
    const extLines = [];
    for (const f of features){
      if (f.noExt) continue;
      // A feature with `slide` lies on an edge of its element that spans
      // [lo, hi] across: the extension line starts from the nearest point
      // of that edge, so a dimension line crossing the edge needs none.
      const from = f.slide ? Math.min(Math.max(L, f.slide[0]), f.slide[1]) : f.w;
      const d = L - from;
      if (Math.abs(d) <= EXT_GAP + 0.5) continue; // the line passes (almost) through the feature itself
      const sgn = d > 0 ? 1 : -1;
      extLines.push(seg(axis, f.u, from + sgn * EXT_GAP, f.u, L + sgn * EXT_OVERSHOOT));
    }

    // Arrow tips at a and b. Normally pointing outward (away from each
    // other); on a short span they sit outside and point inward.
    const dirA = short ? 1 : -1, dirB = -dirA;
    const arrows = [[a, dirA], [b, dirB]].map(([u, dir]) => {
      const tip = xy(axis, u, L);
      const back = xy(axis, u - dir * ARROW_LEN, L);
      const perp = xy(axis, 0, ARROW_WIDTH / 2);
      return [
        { x: tip.x, y: tip.y, bulge: 0 },
        { x: back.x + perp.x, y: back.y + perp.y, bulge: 0 },
        { x: back.x - perp.x, y: back.y - perp.y, bulge: 0 },
      ];
    });

    const tc = xy(axis, tu, tw0);
    return {
      L, axis, textRect, dimLine, extLines, arrows, lineA, lineB, owner: req.owner,
      text: { x: tc.x, y: tc.y, text: label, angle: axis === 'h' ? 0 : Math.PI / 2 },
    };
  }

  // Stops early (returning something >= limit) once the sum reaches
  // `limit`: the cheap checks against other dimensions run first, the
  // geometry queries last.
  function penalty(c, occ, geom, bounds, inner, limit){
    let s = 0;
    const tr = c.textRect;

    // Label against other labels and dimension lines, and the tabletop.
    for (const r of occ.texts) if (rectsOverlap(r, tr)) s += W_TEXT_TEXT;
    for (const l of occ.lines) s += W_TEXT_DIMLINE * clipLen(l, tr);
    if (inner && (tr.minX < bounds.minX || tr.maxX > bounds.maxX || tr.minY < bounds.minY || tr.maxY > bounds.maxY)) s += W_TEXT_OUTSIDE;
    for (const f of occ.footprints){
      if (f.owner === c.owner) continue;
      if (rectsOverlap(f.clearBox, tr)) s += W_TEXT_FOREIGN;
      if (clipLen(c.dimLine, f.clearBox) > 0) s += W_LINE_FOREIGN;
    }
    if (s >= limit) return s;

    // This dimension's own lines against labels already placed.
    for (const l of [c.dimLine, ...c.extLines]){
      for (const r of occ.texts) s += W_TEXT_DIMLINE * clipLen(l, r);
    }

    // Dimension line against other dimension lines.
    for (const d of occ.dims){
      if (d.axis === c.axis){
        if (Math.abs(d.L - c.L) < PARALLEL_MIN && Math.min(d.lineB, c.lineB) - Math.max(d.lineA, c.lineA) > 0) s += W_PARALLEL;
      } else if (segsCross(d.seg, c.dimLine)) s += W_DIM_CROSS;
    }
    if (s >= limit) return s;

    // Label against drawn geometry.
    geom.query(tr, (g) => { s += W_TEXT_GEOM * clipLen(g, tr); });
    if (s >= limit) return s;

    // Dimension line against drawn geometry: crossings and running along it.
    // Trimmed a little at both ends so touching the measured feature at the
    // arrow tip isn't counted as a crossing.
    const t = 1.5;
    const ln = c.axis === 'h'
      ? { x1: Math.min(c.dimLine.x1, c.dimLine.x2) + t, y1: c.L, x2: Math.max(c.dimLine.x1, c.dimLine.x2) - t, y2: c.L }
      : { x1: c.L, y1: Math.min(c.dimLine.y1, c.dimLine.y2) + t, x2: c.L, y2: Math.max(c.dimLine.y1, c.dimLine.y2) - t };
    const lb = segBox(ln);
    const near = { minX: lb.minX - 1, minY: lb.minY - 1, maxX: lb.maxX + 1, maxY: lb.maxY + 1 };
    geom.query(near, (g) => {
      if (segsCross(g, ln)) s += W_LINE_GEOM_CROSS;
      else s += W_LINE_GEOM_ALONG * clipLen(g, near); // only a segment lying along the line stays inside this thin box
    });

    // Extension lines running along drawn geometry (on top of another
    // element's edge, say): only lengths longer than the thin box is wide
    // count, so merely starting at or crossing a contour costs nothing.
    for (const e of c.extLines){
      const eb = segBox(e);
      const thin = { minX: eb.minX - 1, minY: eb.minY - 1, maxX: eb.maxX + 1, maxY: eb.maxY + 1 };
      geom.query(thin, (g) => {
        const len = clipLen(g, thin);
        if (len > 3) s += W_LINE_GEOM_ALONG * len;
      });
    }
    return s;
  }

  function commit(c, occ){
    occ.texts.push(c.textRect);
    occ.lines.push(c.dimLine, ...c.extLines);
    occ.dims.push({ axis: c.axis, L: c.L, lineA: c.lineA, lineB: c.lineB, seg: c.dimLine });
    const asEntry = (s) => ({ contour: [{ x: s.x1, y: s.y1, bulge: 0 }, { x: s.x2, y: s.y2, bulge: 0 }], layer: 'DIMENSIONS', closed: false });
    return {
      entries: [
        ...c.extLines.map(asEntry),
        asEntry(c.dimLine),
        ...c.arrows.map(contour => ({ contour, layer: 'DIMENSIONS', closed: true })),
      ],
      texts: [c.text],
    };
  }



  // A placed instance's shapes in the element's own coordinates, with its
  // instance parameters applied.
  function localShapes(element, instance){
    const data = element.VARIANTS[instance.type] || element.VARIANTS[element.defaultVariant];
    return { data, shapes: Shapes.applyParams(data.shapes, element.params, instance) };
  }

  // Text with a leader ending in an arrow on the element's long middle line.
  // Placed last, where it covers the least.
  function placeCallout(text, element, instance, params, occ, geom, bounds){
    const b = Shapes.bounds(localShapes(element, instance).shapes);
    const alongX = b.maxX - b.minX >= b.maxY - b.minY;
    const len = Math.max(b.maxX - b.minX, b.maxY - b.minY);
    const mid = { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 };
    const tw = textWidth(text);
    let best = null, bestScore = Infinity;
    for (let k = -16; k <= 16; k++) {
      const off = len * k / 40; // up to 40 % of the length either way
      const tip = embeddableLocalToWorld({ x: mid.x + (alongX ? off : 0), y: mid.y + (alongX ? 0 : off) }, instance, params);
      const nearTip = { minX: tip.x - 2 * ARROW_LEN, maxX: tip.x + 2 * ARROW_LEN, minY: tip.y - 2 * ARROW_LEN, maxY: tip.y + 2 * ARROW_LEN };
      const onDims = occ.lines.reduce((sum, l) => sum + clipLen(l, nearTip), 0);
      for (const rise of CALLOUT_RISES) for (const sy of [1, -1]) for (const sx of [1, -1]) {
        let s = W_CALLOUT_OFF_CENTER * Math.abs(off) + W_CALLOUT_ON_DIM * onDims + rise;
        if (s >= bestScore) continue;
        const elbow = { x: tip.x + sx * rise * 0.7, y: tip.y + sy * rise };
        const end = { x: elbow.x + sx * CALLOUT_SHELF, y: elbow.y };
        const at = { x: end.x + sx * (TEXT_PAD + tw / 2), y: end.y };
        const rect = { minX: at.x - tw / 2 - TEXT_PAD, maxX: at.x + tw / 2 + TEXT_PAD, minY: at.y - TEXT_H / 2 - TEXT_PAD, maxY: at.y + TEXT_H / 2 + TEXT_PAD };
        const leader = [{ x1: tip.x, y1: tip.y, x2: elbow.x, y2: elbow.y }, { x1: elbow.x, y1: elbow.y, x2: end.x, y2: end.y }];
        if (rect.minX < bounds.minX || rect.maxX > bounds.maxX || rect.minY < bounds.minY || rect.maxY > bounds.maxY) s += W_TEXT_OUTSIDE;
        for (const r of occ.texts) {
          if (rectsOverlap(r, rect)) s += W_TEXT_TEXT;
          for (const l of leader) s += W_TEXT_DIMLINE * clipLen(l, r);
        }
        for (const l of occ.lines) {
          s += W_TEXT_DIMLINE * clipLen(l, rect);
          for (const m of leader) if (segsCross(l, m)) s += W_DIM_CROSS;
        }
        for (const f of occ.footprints) if (f.owner !== instance && rectsOverlap(f.clearBox, rect)) s += W_TEXT_FOREIGN;
        if (s >= bestScore) continue;
        geom.query(rect, (g) => { s += W_TEXT_GEOM * clipLen(g, rect); });
        for (const l of leader) geom.query(segBox(l), (g) => { if (segsCross(g, l)) s += W_LINE_GEOM_CROSS; });
        if (s < bestScore) { bestScore = s; best = { tip, elbow, leader, rect, at }; }
      }
    }
    if (!best) return { entries: [], texts: [] };
    const { tip, elbow, leader, rect, at } = best;
    occ.texts.push(rect);
    occ.lines.push(...leader);
    const d = Math.hypot(elbow.x - tip.x, elbow.y - tip.y);
    const ux = (elbow.x - tip.x) / d, uy = (elbow.y - tip.y) / d, hw = ARROW_WIDTH / 2;
    const back = { x: tip.x + ux * ARROW_LEN, y: tip.y + uy * ARROW_LEN };
    return {
      entries: [
        ...leader.map(l => ({ contour: [{ x: l.x1, y: l.y1, bulge: 0 }, { x: l.x2, y: l.y2, bulge: 0 }], layer: 'DIMENSIONS', closed: false })),
        { contour: [
          { x: tip.x, y: tip.y, bulge: 0 },
          { x: back.x - uy * hw, y: back.y + ux * hw, bulge: 0 },
          { x: back.x + uy * hw, y: back.y - ux * hw, bulge: 0 },
        ], layer: 'DIMENSIONS', closed: true },
      ],
      texts: [{ x: at.x, y: at.y, text, angle: 0 }],
    };
  }

  // --------------------------------------------------------------------------
  // Requests. p1/p2 are the measured feature points; the dimension measures
  // their distance along `axis` ('h' = along x, 'v' = along y).
  /** @returns {any} */
  function request(axis, p1, p2, opts = {}){
    const u1 = uOf(axis, p1), u2 = uOf(axis, p2);
    if (Math.abs(u2 - u1) < 0.01) return null;
    const features = [p1, p2].map((p, i) => ({
      u: uOf(axis, p), w: wOf(axis, p),
      noExt: !!(opts.noExt && opts.noExt[i]),
      slide: (opts.slide && opts.slide[i]) || null,
    }));
    return {
      axis, features,
      a: Math.min(u1, u2), b: Math.max(u1, u2),
      label: formatMm(Math.abs(u2 - u1)),
      ...opts,
    };
  }

  /** @param {Params} params @param {Entry[]} [drawingEntries] */
  function build(params, drawingEntries){
    if (!params.dimensionsOn) return { entries: [], texts: [] };
    const { W, H } = params;
    const entries = [];
    const texts = [];
    const geom = geometryIndex(drawingEntries || Drawing.build(params));

    // Outer rows start beyond whatever geometry sticks out of the tabletop
    // on that side (a pult's front lip, for instance).
    const ext = { minX: 0, minY: 0, maxX: W, maxY: H };
    for (const g of geom.segs){
      ext.minX = Math.min(ext.minX, g.box.minX); ext.maxX = Math.max(ext.maxX, g.box.maxX);
      ext.minY = Math.min(ext.minY, g.box.minY); ext.maxY = Math.max(ext.maxY, g.box.maxY);
    }
    const SIDES = {
      bottom: { axis: 'h', base: ext.minY, dir: -1 },
      top:    { axis: 'h', base: ext.maxY, dir: 1 },
      left:   { axis: 'v', base: ext.minX, dir: -1 },
      right:  { axis: 'v', base: ext.maxX, dir: 1 },
    };
    const tableBounds = { minX: 0, minY: 0, maxX: W, maxY: H };
    const onBoundary = (v, max) => Math.abs(v) < 0.5 || Math.abs(v - max) < 0.5;

    const inner = [];   // requests with a preferred across-position `pref`
    const outer = [];   // requests with a `side`
    const overall = [];
    const addInner = (r) => { if (r) inner.push(r); };
    const addOuter = (r) => { if (r) outer.push(r); };
    // A chain along one edge, on one line: from the edge at 0 through every
    // cutout's sides to the edge at `end` — widths, the gaps between
    // cutouts and the distances to both edges. `spans` are [lo, hi] along
    // the edge; `w` is the edge's own across-coordinate.
    const addChain = (side, axis, w, spans, end) => {
      const us = [0];
      spans.slice().sort((s1, s2) => s1[0] - s2[0]).forEach(([lo, hi]) => {
        us.push(Math.max(lo, us[us.length - 1]), Math.max(hi, us[us.length - 1]));
      });
      us.push(Math.max(end, us[us.length - 1]));
      const pt = (u) => (axis === 'h' ? { x: u, y: w } : { x: w, y: u });
      const links = [];
      for (let i = 1; i < us.length; i++){
        // Each point gets one extension line: from the link that starts there.
        const r = request(axis, pt(us[i - 1]), pt(us[i]), { noExt: [links.length > 0, false] });
        if (r) links.push(r);
      }
      if (links.length) outer.push({ axis, side, chain: links, a: 0, b: end });
    };

    // Bottom trapezoid notch: width at the tabletop's bottom edge (outside),
    // width at its flat top and its height (inside, next to the notch).
    // When shifted, the outside width becomes a chain with the distances
    // to both side edges.
    if (params.notchOn) {
      const cx = W / 2 + (params.notchShift || 0);
      const nBL = { x: cx - params.notchBottom / 2, y: 0 };
      const nBR = { x: cx + params.notchBottom / 2, y: 0 };
      const nTL = { x: cx - params.notchTop / 2, y: params.notchH };
      const nTR = { x: cx + params.notchTop / 2, y: params.notchH };
      if (params.notchShift) addChain('bottom', 'h', 0, [[nBL.x, nBR.x]], W);
      else addOuter(request('h', nBL, nBR, { side: 'bottom' }));
      addInner(request('h', nTL, nTR, { pref: params.notchH + 12 }));
      addInner(request('v', nBR, nTR, { pref: nBR.x + 15, noExt: [true, false] }));
    }

    // Corner cut: its width along the front edge and its depth on the side
    // it opens to, both outside the tabletop.
    const cut = tabletopCornerCut(params);
    if (cut) {
      const right = cut.side === 'right';
      const legCorner = { x: right ? cut.x0 : cut.x1, y: 0 };
      const sideCorner = { x: right ? W : 0, y: cut.d };
      addOuter(request('h', legCorner, sideCorner, { side: 'bottom' }));
      addOuter(request('v', legCorner, sideCorner, { side: right ? 'right' : 'left' }));
    }

    // Trapezoid: the back edge left between the slanted cuts, and one
    // cut's width and depth (they are the same on both sides).
    const trap = tabletopTrapCut(params);
    if (trap) {
      const sideCorner = { x: 0, y: H - trap.d }, backCorner = { x: trap.w, y: H };
      addOuter(request('h', sideCorner, backCorner, { side: 'top' }));
      addOuter(request('h', backCorner, { x: W - trap.w, y: H }, { side: 'top' }));
      addOuter(request('v', sideCorner, backCorner, { side: 'left' }));
    }

    // Top notches: one centred notch gets just its width; a shifted one,
    // or several, one chain along the back edge (widths, gaps, edges).
    const topSpans = (params.topNotches || [])
      .filter(n => n.type !== 'none' && n.width > 0 && n.dimensionsOn !== false)
      .map(n => { const cx = W / 2 + (n.offset || 0); return [cx - n.width / 2, cx + n.width / 2]; });
    if (topSpans.length === 1 && Math.abs(topSpans[0][0] + topSpans[0][1] - W) < 0.01) {
      addOuter(request('h', { x: topSpans[0][0], y: H }, { x: topSpans[0][1], y: H }, { side: 'top' }));
    } else if (topSpans.length) addChain('top', 'h', H, topSpans, W);

    // Embeddable elements: from the anchor to the element's own origin,
    // along each axis with a nonzero inset. An element sitting on an edge
    // gets its along-edge position dimensioned outside, on that edge.
    // Footprint (bounding box) of every placed element, so a label isn't
    // put on top of an element it doesn't belong to.
    const footprints = [];
    for (const element of Elements.all()){
      if (!element.paramsKey) continue;
      for (const instance of (params[element.paramsKey] || [])) {
        const parts = element.buildContours({ ...params, [element.paramsKey]: [instance] }) || [];
        // body: without the cable channel, which may run far from the element
        const box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
        const body = { ...box };
        for (const part of parts) for (const v of part.contour) {
          for (const b of /^CABLE_CHANNEL/.test(part.layer) ? [box] : [box, body]) {
            b.minX = Math.min(b.minX, v.x); b.maxX = Math.max(b.maxX, v.x);
            b.minY = Math.min(b.minY, v.y); b.maxY = Math.max(b.maxY, v.y);
          }
        }
        if (box.minX < box.maxX) footprints.push({ owner: instance, box, body: body.minX < body.maxX ? body : box, clearBox: {
          minX: box.minX - FOREIGN_CLEAR, minY: box.minY - FOREIGN_CLEAR, maxX: box.maxX + FOREIGN_CLEAR, maxY: box.maxY + FOREIGN_CLEAR,
        } });
      }
    }

    for (const element of Elements.all()){
      if (!element.paramsKey) continue;
      for (const instance of (params[element.paramsKey] || [])) {
        if (instance.dimensionsOn === false) continue;
        const anchorPt = Elements.resolveAnchor(instance.anchor, { x: 0, y: 0 }, tableBounds);
        const center = Elements.resolveInset(instance.anchor, instance.insetX, instance.insetY, tableBounds);
        // The element's origin often lies on an edge of its own footprint
        // (a PC holder's front face): then the dimension may meet that
        // edge anywhere along it, without an extension line.
        const fp = footprints.find(f => f.owner === instance);
        const box = fp && fp.box;
        const on = (v, lo, hi) => Math.abs(v - lo) < 0.5 || Math.abs(v - hi) < 0.5;
        const slideX = box && on(center.x, box.minX, box.maxX) ? [null, [box.minY, box.maxY]] : null;
        const slideY = box && on(center.y, box.minY, box.maxY) ? [null, [box.minX, box.maxX]] : null;
        // On a corner tabletop a part anchored to the front is measured
        // from the front edge where it is (the cut's edge over the cut),
        // and one sitting on that edge counts as being on the edge.
        const frontY = /^bottom/.test(instance.anchor) ? tabletopFrontY(params, center.x) : 0;
        const onFront = frontY > 0 && Math.abs(center.y - frontY) < 0.5;
        // An element inside the tabletop, measured from an edge, prefers
        // its dimension outside, in the rows on the nearest side, with an
        // extension line from the element's footprint; inside, next to the
        // element, only when the rows there are crowded (outerAlt).
        const outerAlt = (axis, p1) => {
          if (!box) return null;
          const body = fp.body;
          const hz = axis === 'h';
          const side = hz ? (center.y > H / 2 ? 'top' : 'bottom') : (center.x > W / 2 ? 'right' : 'left');
          const edge = { x: side === 'right' ? W : 0, y: side === 'top' ? H : 0 };
          const q1 = hz ? { x: p1.x, y: edge.y } : { x: edge.x, y: p1.y };
          // Turned to an odd angle, the box's edge may be far from the
          // element itself: then the extension line runs to its center.
          const square = (((instance.rotation || 0) % 90) + 90) % 90 === 0;
          const slide = square ? [null, hz ? [body.minY, body.maxY] : [body.minX, body.maxX]] : null;
          // The extension line's stretch from the element out to the edge:
          // too long, or across another element, and the dimension stays
          // inside, by the element.
          const u = hz ? center.x : center.y;
          const [lo, hi] = hz ? [body.minY, body.maxY] : [body.minX, body.maxX];
          const from = !slide ? (hz ? center.y : center.x) : (side === 'top' || side === 'right') ? hi : lo;
          const to = hz ? edge.y : edge.x;
          const ext = seg(axis, u, from, u, to);
          if (Math.abs(to - from) > EXT_REACH_MAX) return null;
          if (footprints.some(g => g.owner !== instance && clipLen(ext, g.body) > 0)) return null;
          return request(axis, q1, center, { owner: instance, side, slide });
        };
        if (instance.insetX) {
          const p1 = { x: anchorPt.x, y: center.y };
          if (onFront || onBoundary(center.y, H)) addOuter(request('h', p1, center, { owner: instance, side: onFront || Math.abs(center.y) < 0.5 ? 'bottom' : 'top' }));
          else {
            const r = request('h', p1, center, { owner: instance, pref: center.y, noExt: [onBoundary(p1.x, W), false], slide: slideX });
            if (r && !cut && onBoundary(p1.x, W) && (r.outerAlt = outerAlt('h', p1))) addOuter(r);
            else addInner(r);
          }
        }
        if (instance.insetY && !onFront) {
          const p1 = { x: center.x, y: frontY || anchorPt.y };
          if (onBoundary(center.x, W)) addOuter(request('v', p1, center, { owner: instance, side: Math.abs(center.x) < 0.5 ? 'left' : 'right' }));
          else {
            const r = request('v', p1, center, { owner: instance, pref: center.x, noExt: [frontY > 0 || onBoundary(p1.y, H), false], slide: slideY });
            if (r && !cut && !frontY && onBoundary(p1.y, H) && (r.outerAlt = outerAlt('v', p1))) addOuter(r);
            else addInner(r);
          }
        }
      }
    }

    // Sizes set per instance (a parameter with `dimension: true`): the extent
    // of the first shape it drives. Only for an instance that isn't turned to
    // an odd angle: dimension lines are horizontal or vertical.
    for (const element of Elements.all()){
      if (!element.paramsKey) continue;
      for (const prm of (element.params || []).filter(q => q.dimension)) {
        for (const instance of (params[element.paramsKey] || [])) {
          if (instance.dimensionsOn === false) continue;
          const drive = prm.drives[0];
          const shape = localShapes(element, instance).shapes.find(s => s.name === drive.shape);
          if (!shape) continue;
          const b = Shapes.bounds([shape]);
          const ends = drive.field === 'h'
            ? [{ x: (b.minX + b.maxX) / 2, y: b.minY }, { x: (b.minX + b.maxX) / 2, y: b.maxY }]
            : [{ x: b.minX, y: (b.minY + b.maxY) / 2 }, { x: b.maxX, y: (b.minY + b.maxY) / 2 }];
          const [p1, p2] = ends.map(q => embeddableLocalToWorld(q, instance, params));
          const axis = Math.abs(p1.y - p2.y) < 0.01 ? 'h' : Math.abs(p1.x - p2.x) < 0.01 ? 'v' : null;
          if (!axis) continue;
          // beside the shape, never on top of it
          const w = wOf(axis, p1);
          const half = (drive.field === 'h' ? b.maxX - b.minX : b.maxY - b.minY) / 2;
          addInner(request(axis, p1, p2, { owner: instance, pref: w + half + 15, avoid: [w - half - 10, w + half + 10] }));
        }
      }
    }

    // Underframe: the horizontal inset from the tabletop's left edge (and
    // the right one, when the frame is shifted sideways) to the frame (inside, along the frame's top), and the vertical shift away
    // from its centered position (outside, on the left).
    if (params.underframeType !== 'none') {
      const logic = Elements.all().find(e => e.id === 'underframe');
      const data = logic.VARIANTS[params.underframeType];
      if (data && data.corner) {
        // Corner frame: the back arm's end leg from the far end, the side
        // arm's end leg from the front edge, each along the leg's plate.
        const g = logic.cornerGeometry(params);
        const half = 300; // about half an end leg's top plate
        const insetH = params.underframeInsetH;
        const y = g.yc + half;
        if (insetH) addInner(g.side === 'left'
          ? request('h', { x: W - insetH, y }, { x: W, y }, { pref: y + 15, noExt: [false, true] })
          : request('h', { x: 0, y }, { x: insetH, y }, { pref: y + 15, noExt: [true, false] }));
        const x = g.side === 'left' ? g.xc + half : g.xc - half;
        if (g.insetFront) addInner(request('v', { x, y: 0 }, { x, y: g.insetFront }, { pref: x + (g.side === 'left' ? 15 : -15), noExt: [true, false] }));
      } else if (data) {
        const insetL = underframeSideInset(params, 'left'), insetR = underframeSideInset(params, 'right');
        const insetV = params.underframeInsetV || 0;
        const centeredTopY = (underframeBaseY(params) + H) / 2 + data.height / 2;
        const actualTopY = centeredTopY + insetV;
        if (insetL) addInner(request('h', { x: 0, y: actualTopY }, { x: insetL, y: actualTopY }, { pref: actualTopY + 15, noExt: [true, false] }));
        // Shifted sideways: the two insets differ, so the right one too.
        if (params.underframeShift && insetR) addInner(request('h', { x: W - insetR, y: actualTopY }, { x: W, y: actualTopY }, { pref: actualTopY + 15, noExt: [false, true] }));
        if (insetV) addOuter(request('v', { x: 0, y: centeredTopY }, { x: 0, y: actualTopY }, { side: 'left' }));
      }
    }

    // Overall width (below) and height (left): always the outermost row.
    // On a corner tabletop from the real corners, not from the cut's air.
    const leftCut = cut && cut.side === 'left', rightCut = cut && cut.side === 'right';
    overall.push(request('h', { x: 0, y: leftCut ? cut.d : 0 }, { x: W, y: rightCut ? cut.d : 0 }, { side: 'bottom', outermost: true }));
    overall.push(request('v', { x: leftCut ? cut.x1 : 0, y: 0 }, { x: trap ? trap.w : 0, y: H }, { side: 'left', outermost: true }));

    // ---- placement -------------------------------------------------------
    const occ = { texts: [], lines: [], dims: [], footprints };
    const rowsUsed = { bottom: -1, top: -1, left: -1, right: -1 };
    // A candidate is first just its position and preference cost (cheap);
    // its geometry is built only when it gets scored. Scored cheapest
    // first: once the preference cost alone reaches the best total found
    // so far, nothing later can win.
    function place(req, specs){
      specs.sort((s1, s2) => s1.cost - s2.cost);
      let best = null, bestScore = Infinity;
      for (const sp of specs){
        if (sp.cost >= bestScore) break;
        const c = candidate(sp.req || req, sp.L, sp.side);
        const sc = penalty(c, occ, geom, tableBounds, !!sp.inner, bestScore - sp.cost) + sp.cost;
        if (sc < bestScore) { bestScore = sc; best = c; best.row = sp.row; }
      }
      const out = commit(best, occ);
      entries.push(...out.entries);
      texts.push(...out.texts);
      return best;
    }

    function innerSpecs(req, base){
      /** @type {{ req?: any, L: number, side: number, inner?: boolean, cost: number, row?: number }[]} */
      const specs = [];
      const maxW = req.axis === 'h' ? H : W;
      for (let d = -INNER_RANGE; d <= INNER_RANGE; d += INNER_STEP){
        const L = req.pref + d;
        if (L < INNER_MARGIN || L > maxW - INNER_MARGIN) continue;
        if (req.avoid && L > req.avoid[0] && L < req.avoid[1]) continue;
        for (const side of [1, -1]) specs.push({ req, L, side, inner: true, cost: base + W_SHIFT * Math.abs(d) });
      }
      return specs;
    }

    // Inner first, in definition order.
    for (const req of inner){
      const specs = innerSpecs(req, 0);
      if (!specs.length) specs.push({ L: req.pref, side: 1, inner: true, cost: 0 });
      place(req, specs);
    }

    // Outer: shorter spans nearer to the part, longer ones further out.
    function placeOuter(req){
      const out = req.outerAlt || req;
      const side = SIDES[out.side];
      const first = out.outermost ? rowsUsed[out.side] + 1 : 0;
      const specs = req.outerAlt ? innerSpecs(req, W_INNER_FALLBACK) : [];
      for (let row = first; row <= first + MAX_ROWS; row++){
        const L = side.base + side.dir * (OUTER_GAP + row * ROW_STEP);
        specs.push({ req: out, L, side: side.dir, row, cost: W_ROW * (row - first) });
      }
      const best = place(req, specs);
      if (best.row !== undefined) rowsUsed[out.side] = Math.max(rowsUsed[out.side], best.row);
    }
    // A chain: all its links on one row. Within the chain a label that
    // would land on its neighbour's (a short link) goes to the other side.
    function placeChain(ch){
      const side = SIDES[ch.side];
      let best = null, bestScore = Infinity;
      for (let row = 0; row <= MAX_ROWS; row++){
        let score = W_ROW * row;
        if (score >= bestScore) break;
        const L = side.base + side.dir * (OUTER_GAP + row * ROW_STEP);
        const trial = { ...occ, texts: occ.texts.slice(), lines: occ.lines.slice(), dims: occ.dims.slice() };
        const cands = [];
        for (const link of ch.chain){
          let c = candidate(link, L, side.dir);
          if (cands.some(o => rectsOverlap(o.textRect, c.textRect))) c = candidate(link, L, -side.dir);
          // Links of one chain share the line: not "parallel lines on top of each other".
          score += penalty(c, { ...trial, dims: occ.dims }, geom, tableBounds, false, Infinity);
          commit(c, trial);
          cands.push(c);
        }
        if (score < bestScore) { bestScore = score; best = { row, cands }; }
      }
      for (const c of best.cands){
        const out = commit(c, occ);
        entries.push(...out.entries);
        texts.push(...out.texts);
      }
      rowsUsed[ch.side] = Math.max(rowsUsed[ch.side], best.row);
    }
    outer.sort((r1, r2) => (r1.b - r1.a) - (r2.b - r2.a)).forEach(r => (r.chain ? placeChain(r) : placeOuter(r)));
    overall.forEach(placeOuter);

    for (const element of Elements.all()){
      if (!element.paramsKey) continue;
      for (const instance of (params[element.paramsKey] || [])) {
        const { callout } = localShapes(element, instance).data;
        if (!callout) continue;
        const out = placeCallout(callout, element, instance, params, occ, geom, tableBounds);
        entries.push(...out.entries);
        texts.push(...out.texts);
      }
    }

    return { entries, texts };
  }

  return { build, formatMm };
})();
