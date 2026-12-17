// ============================================================================
// UI app: click an element on the preview to go to its settings. A click on
// an element (its pocket, its outline, its cable channel, a cutout's air)
// scrolls its list row into view, flashes it briefly in its section's own
// colour and puts the cursor into its first position field. Nothing is
// drawn over the preview and nothing stays selected.
//
// What belongs to what comes from the contours' `source` tags (see
// Elements): { key, index } = the list and its row, or a fixed part of the
// form ('underframe', 'shape'). A click on the tabletop itself, away from
// every element, goes to its size; a click off the tabletop, to the
// project's fields (order number).
// ============================================================================

(function(){
  const el = UI.el;
  const svg = el('stage');
  const preview = el('preview');
  const controls = el('controls');

  const CLICK_SLOP_PX = 5;   // a press that moved further is a pan, not a click
  const NEAR_PX = 6;         // how close to a line counts as on it

  let last = null;           // { p, entries } of the last render
  let candidates = null;     // hit-test cache for `last`, built on demand

  // ---------- where an element's fields are ----------
  // The fixed parts of the form have their own fieldsets; list items are
  // rows of `<key>List`.
  const FIXED_SECTIONS = { underframe: 'underframe', shape: 'ergo', tabletop: 'tabletop' };
  const FIXED_FOCUS = { underframe: 'underframeType', shape: 'tabletopShape', tabletop: 'rectW', project: 'orderNumber' };

  function rowOf(source){
    if (!source) return null;
    if (source.key === 'project') return el('orderHeader');
    if (source.index == null) {
      const section = FIXED_SECTIONS[source.key];
      return section ? controls.querySelector(`fieldset[data-section="${section}"]`) : null;
    }
    const list = el(`${source.key}List`);
    return list ? list.querySelectorAll(':scope > .instance-row')[source.index] || null : null;
  }

  // The browser's own smooth scroll has no speed setting and is slow over a
  // long form: a short ease-out of our own, the row centred in the panel.
  const SCROLL_MS = 180;
  let scrollFrame = 0;
  function scrollToRow(row){
    cancelAnimationFrame(scrollFrame);
    const box = controls.getBoundingClientRect(), r = row.getBoundingClientRect();
    const max = controls.scrollHeight - controls.clientHeight;
    const from = controls.scrollTop;
    const to = Math.max(0, Math.min(max, from + r.top - box.top - Math.max(0, (controls.clientHeight - r.height) / 2)));
    if (Math.abs(to - from) < 1) return;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) { controls.scrollTop = to; return; }
    const t0 = performance.now();
    const step = (now) => {
      const t = Math.min(1, (now - t0) / SCROLL_MS);
      controls.scrollTop = from + (to - from) * (1 - Math.pow(1 - t, 3));
      if (t < 1) scrollFrame = requestAnimationFrame(step);
    };
    scrollFrame = requestAnimationFrame(step);
  }

  function goTo(source){
    const row = rowOf(source);
    if (!row) return;
    scrollToRow(row);
    controls.querySelectorAll('.flash').forEach(n => n.classList.remove('flash'));
    void row.offsetWidth; // restart the animation on a repeated click
    row.classList.add('flash');
    const field = source.index == null
      ? el(FIXED_FOCUS[source.key])
      : row.querySelector('input[data-field="insetX"]') || row.querySelector('input[type="number"]') || row.querySelector('select');
    if (field) field.focus({ preventScroll: true });
  }
  controls.addEventListener('animationend', (e) => {
    if (e.animationName === 'section-flash') e.target.classList.remove('flash');
  });

  // ---------- hit test ----------
  function pointInPolygon(pt, poly){
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[i], b = poly[j];
      if ((a.y > pt.y) !== (b.y > pt.y) && pt.x < (b.x - a.x) * (pt.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
    }
    return inside;
  }
  function distToPolyline(pt, poly){
    let best = Infinity;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      const dx = b.x - a.x, dy = b.y - a.y;
      const len2 = dx * dx + dy * dy;
      const t = len2 ? Math.max(0, Math.min(1, ((pt.x - a.x) * dx + (pt.y - a.y) * dy) / len2)) : 0;
      best = Math.min(best, Math.hypot(pt.x - (a.x + t * dx), pt.y - (a.y + t * dy)));
    }
    return best;
  }
  function polygonArea(poly){
    let s = 0;
    for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length]; s += a.x * b.y - b.x * a.y; }
    return Math.abs(s / 2);
  }

  function buildCandidates(){
    const list = [];
    list.tabletop = [];
    if (!last || !last.entries) return list;
    for (const e of last.entries) {
      if (e.source && e.source.key === 'tabletop' && e.layer === 'OUTLINE') {
        const poly = Geo.tessellateContour(e.contour, 32, true);
        if (poly.length > 2) list.tabletop.push(poly);
        continue;
      }
      if (!e.source || e.source.key === 'tabletop' || e.layer === 'DIMENSIONS') continue;
      const poly = Geo.tessellateContour(e.contour, 32, true);
      if (poly.length > 2) list.push({ source: e.source, poly, area: polygonArea(poly) });
    }
    const outline = Elements.all().find(e => e.id === 'tabletopOutline');
    for (const r of outline.cutoutRegions(last.p)) {
      const poly = Geo.tessellateContour(r.contour, 32, true);
      if (poly.length > 2) list.push({ source: r.source, poly, area: polygonArea(poly) });
    }
    return list;
  }

  // Client pixel -> drawing mm (Y up), and how many mm one pixel is.
  function toDrawing(clientX, clientY){
    const ctm = svg.getScreenCTM();
    if (!ctm || !last) return null;
    const q = new DOMPoint(clientX, clientY).matrixTransform(ctm.inverse());
    return { pt: { x: q.x, y: last.p.H - q.y }, mmPerPx: 1 / Math.hypot(ctm.a, ctm.b) };
  }

  // What is under the point: the smallest element it is inside of, else
  // the nearest line within reach (thin parts: channels, slots).
  function hitTest(clientX, clientY){
    const at = toDrawing(clientX, clientY);
    if (!at) return null;
    if (!candidates) candidates = buildCandidates();
    const tol = NEAR_PX * at.mmPerPx;
    let inside = null, near = null, nearDist = Infinity;
    for (const c of candidates) {
      if (pointInPolygon(at.pt, c.poly)) {
        if (!inside || c.area < inside.area) inside = c;
        continue;
      }
      const d = distToPolyline(at.pt, c.poly);
      if (d <= tol && d < nearDist) { near = c; nearDist = d; }
    }
    const best = inside || near;
    return best ? best.source : null;
  }

  // What a click goes to: the element under it, else the tabletop if the
  // point is on it, else the project.
  function clickTarget(clientX, clientY){
    const hit = hitTest(clientX, clientY);
    if (hit) return hit;
    const at = toDrawing(clientX, clientY);
    if (at && candidates && candidates.tabletop.some(poly => pointInPolygon(at.pt, poly))) return { key: 'tabletop' };
    return { key: 'project' };
  }

  // ---------- events ----------
  let press = null;
  preview.addEventListener('pointerdown', (e) => {
    if (e.target.closest('#zoomControls, #issuesBadge, #issuesList')) { press = null; return; }
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    press = press ? { multi: true } : { x: e.clientX, y: e.clientY };
  });
  preview.addEventListener('pointerup', (e) => {
    const start = press;
    press = null;
    if (!start || start.multi || Math.hypot(e.clientX - start.x, e.clientY - start.y) > CLICK_SLOP_PX) return;
    goTo(clickTarget(e.clientX, e.clientY));
  });
  preview.addEventListener('pointercancel', () => { press = null; });

  // Pointer cursor over anything clickable (mouse only).
  let hoverFrame = 0;
  preview.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse' || e.buttons || hoverFrame) return;
    hoverFrame = requestAnimationFrame(() => {
      hoverFrame = 0;
      preview.classList.toggle('over-element', clickTarget(e.clientX, e.clientY).key !== 'project');
    });
  });

  UI.onRender((result) => {
    last = result;
    candidates = null;
  });

  UI.goToElement = goTo;
  UI.hitTest = hitTest;
})();
