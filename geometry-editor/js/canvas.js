// ============================================================================
// Canvas — draws the open variant into the viewport: every shape with
// its layer's colour (Layers.registry style), the selection on top, the
// cable node marker, and the overlay (handles + whatever the active tool
// draws + the snap marker). Also keeps the outlines used for hit testing.
// ============================================================================
const Canvas = (() => {
  const hidden = new Set();          // hidden layer names
  let hitCache = [];                 // [{i, polys}]
  let snapMark = null;               // {x, y, kind} in world
  let toolOverlay = () => '';        // set by Tools: returns screen-space SVG markup

  const esc = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  function styleOf(layer){
    const def = Layers.get(layer);
    const st = (def && def.style) || { stroke: '#ff3b6b' };
    return { stroke: st.stroke, strokeOpacity: st.strokeOpacity ?? 1, dashed: !!st.dashed, unknown: !def };
  }

  const isHidden = (s) => Shapes.layersOf(s).every(l => hidden.has(l));

  function pathD(verts){ return Geo.contourToSvgPath(verts, false, 0, true); }

  function render(){
    const shapes = Doc.shapes();
    const sel = new Set(Doc.getSelection());
    hitCache = [];
    let html = '', selHtml = '';
    shapes.forEach((s, i) => {
      if (isHidden(s)) return;
      let parts;
      try { parts = Shapes.shapeToParts(s); } catch (e) { return; }
      hitCache.push({ i, polys: parts.map(p => Geo.tessellateContour(p.verts, 72)) });
      for (const p of parts) {
        if (hidden.has(p.layer)) continue;
        const st = styleOf(p.layer);
        const d = pathD(p.verts);
        html += `<path class="shape${st.dashed ? ' dashed' : ''}${st.unknown ? ' unknown' : ''}" data-i="${i}" d="${d}" style="stroke:${st.stroke};stroke-opacity:${st.strokeOpacity};fill:${st.stroke}"/>`;
        if (sel.has(i)) selHtml += `<path class="shape-sel" d="${d}"/>`;
      }
    });
    const v = Doc.variant();
    for (const n of v ? (v.cableNodes || (v.cableNode ? [v.cableNode] : [])) : []) {
      if (!n || !n.dir) continue;
      const { x, y, dir } = n, k = 12 / Viewport.scale();
      html += `<path class="cable-node" d="M${x} ${y}L${x + dir.x * k * 2} ${y + dir.y * k * 2}"/>` +
              `<circle class="cable-node" cx="${x}" cy="${y}" r="${k / 3}"/>`;
    }
    Viewport.world.innerHTML = html + selHtml;
    overlay();
  }

  function handleMarkup(){
    const sel = Doc.selectedShapes();
    if (sel.length !== 1) return '';
    const s = sel[0];
    const vtx = Doc.getVertex();
    let out = '';
    for (const h of ShapeOps.handles(s)) {
      const p = Viewport.toScreen(h);
      if (h.kind === 'insert') {
        out += `<circle class="handle-insert" cx="${p.x}" cy="${p.y}" r="3"/>`;
      } else {
        const active = h.kind === 'vertex' && h.index === vtx;
        out += `<rect class="handle${active ? ' active' : ''}" x="${p.x - 4}" y="${p.y - 4}" width="8" height="8"/>`;
      }
    }
    return out;
  }

  function snapMarkup(){
    if (!snapMark || snapMark.kind === 'free') return '';
    const p = Viewport.toScreen(snapMark);
    if (snapMark.kind === 'grid') return `<circle class="snap grid" cx="${p.x}" cy="${p.y}" r="2.5"/>`;
    const shape = snapMark.kind === 'center' || snapMark.kind === 'origin'
      ? `<circle class="snap" cx="${p.x}" cy="${p.y}" r="6"/>`
      : snapMark.kind === 'mid'
        ? `<path class="snap" d="M${p.x - 6} ${p.y + 5}L${p.x} ${p.y - 6}L${p.x + 6} ${p.y + 5}Z"/>`
        : `<rect class="snap" x="${p.x - 5}" y="${p.y - 5}" width="10" height="10"/>`;
    return shape;
  }

  function overlay(){
    Viewport.overlay.innerHTML = handleMarkup() + toolOverlay() + snapMarkup();
  }

  function setSnap(p){ snapMark = p; overlay(); }
  function setToolOverlay(f){ toolOverlay = f; }

  // Draws shapes (data, not in the doc) as a translucent preview, world
  // coords, into the overlay — used for drawing tools and paste previews.
  function ghostMarkup(shapes){
    let out = '';
    for (const s of shapes) {
      let parts;
      try { parts = Shapes.shapeToParts(s); } catch (e) { continue; }
      for (const p of parts) {
        // Flipping Y also flips SVG's angle direction, so the sweep flag
        // (from the bulge sign) stays right without changing the bulge.
        const pts = p.verts.map(v => ({ ...Viewport.toScreen(v), bulge: v.bulge }));
        const d = Geo.contourToSvgPath(pts, false, 0, true);
        out += `<path class="ghost" d="${d}"/>`;
      }
    }
    return out;
  }

  function setLayerHidden(layer, h){
    if (h) hidden.add(layer); else hidden.delete(layer);
    render();
  }

  return {
    render, overlay, setSnap, setToolOverlay, ghostMarkup, setLayerHidden, esc,
    hit: (p) => ShapeOps.hit(hitCache, p, 6 / Viewport.scale()),
    hitCache: () => hitCache,
    isLayerHidden: (l) => hidden.has(l),
  };
})();
