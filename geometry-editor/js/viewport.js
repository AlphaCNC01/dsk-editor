// ============================================================================
// Viewport — the SVG canvas: world (mm, Y up) <-> screen (px, Y down),
// zoom with the wheel around the cursor, pan with the middle button,
// right button or Space + left button, and an adaptive grid.
//
// Layers inside the <svg>:
//   #vpGrid    — grid and axes, screen coordinates
//   #vpWorld   — the geometry, world coordinates via one transform, so a
//                pan/zoom only rewrites that transform
//   #vpOverlay — handles, snap marker, marquee, measurements, screen
//                coordinates (redrawn by whoever owns them on 'view')
// ============================================================================
const Viewport = (() => {
  const NS = 'http://www.w3.org/2000/svg';
  let svg, gGrid, gWorld, gOverlay;
  let s = 3, tx = 0, ty = 0;     // screen = (tx + x*s, ty - y*s)
  const listeners = [];
  let spaceDown = false;

  const el = (tag, attrs = {}, parent) => {
    const e = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    if (parent) parent.appendChild(e);
    return e;
  };

  function init(svgEl){
    svg = svgEl;
    gGrid = el('g', { id: 'vpGrid' }, svg);
    gWorld = el('g', { id: 'vpWorld' }, svg);
    gOverlay = el('g', { id: 'vpOverlay' }, svg);

    svg.addEventListener('wheel', (ev) => {
      ev.preventDefault();
      const r = svg.getBoundingClientRect();
      zoomAt(Math.exp(-ev.deltaY * 0.0015), ev.clientX - r.left, ev.clientY - r.top);
    }, { passive: false });

    // Panning has priority over tools: middle/right button, or Space+left.
    svg.addEventListener('pointerdown', (ev) => {
      if (!(ev.button === 1 || ev.button === 2 || (ev.button === 0 && spaceDown))) return;
      ev.preventDefault();
      ev.stopImmediatePropagation();
      const sx = ev.clientX, sy = ev.clientY, ox = tx, oy = ty;
      svg.setPointerCapture(ev.pointerId);
      svg.classList.add('panning');
      const move = (e) => { tx = ox + e.clientX - sx; ty = oy + e.clientY - sy; apply(); };
      const up = () => {
        svg.removeEventListener('pointermove', move);
        svg.removeEventListener('pointerup', up);
        svg.classList.remove('panning');
      };
      svg.addEventListener('pointermove', move);
      svg.addEventListener('pointerup', up);
    }, true);
    svg.addEventListener('contextmenu', (ev) => ev.preventDefault());
    window.addEventListener('keydown', (ev) => {
      if (ev.code === 'Space' && !isTyping(ev)) { spaceDown = true; svg.classList.add('space'); ev.preventDefault(); }
    });
    window.addEventListener('keyup', (ev) => {
      if (ev.code === 'Space') { spaceDown = false; svg.classList.remove('space'); }
    });
    new ResizeObserver(() => apply()).observe(svg);
  }

  const isTyping = (ev) => /^(INPUT|TEXTAREA|SELECT)$/.test(ev.target.tagName) || ev.target.isContentEditable
    || (ev.target.closest && ev.target.closest('.CodeMirror'));

  function size(){ const r = svg.getBoundingClientRect(); return { w: r.width, h: r.height }; }
  const toScreen = (p) => ({ x: tx + p.x * s, y: ty - p.y * s });
  function toWorld(ev){
    const r = svg.getBoundingClientRect();
    return { x: (ev.clientX - r.left - tx) / s, y: (ty - (ev.clientY - r.top)) / s };
  }
  const scale = () => s;

  function zoomAt(f, sx, sy){
    const ns = Math.min(Math.max(s * f, 0.05), 400);
    tx = sx - (sx - tx) * (ns / s);
    ty = sy - (sy - ty) * (ns / s);
    s = ns;
    apply();
  }
  function zoomBy(f){ const { w, h } = size(); zoomAt(f, w / 2, h / 2); }

  // Fits world bounds b into the view with some margin.
  function fit(b){
    const { w, h } = size();
    if (!w || !h) return;
    if (!b) b = { minX: -50, minY: -50, maxX: 50, maxY: 50 };
    const bw = Math.max(b.maxX - b.minX, 10), bh = Math.max(b.maxY - b.minY, 10);
    s = Math.min((w - 80) / bw, (h - 80) / bh);
    tx = w / 2 - ((b.minX + b.maxX) / 2) * s;
    ty = h / 2 + ((b.minY + b.maxY) / 2) * s;
    apply();
  }

  // Grid step (mm) so minor lines are at least ~12 px apart: 1-2-5 series.
  function gridStep(){
    for (const st of [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000]) if (st * s >= 12) return st;
    return 1000;
  }

  function drawGrid(){
    const { w, h } = size();
    const st = gridStep();
    const major = st * 5;
    const x0 = Math.floor(-tx / s / st) * st, x1 = (w - tx) / s;
    const y0 = Math.floor((ty - h) / s / st) * st, y1 = ty / s;
    let minor = '', maj = '';
    const isMajor = (v) => Math.abs(v / major - Math.round(v / major)) < 1e-6;
    for (let x = x0; x <= x1; x += st) {
      const X = Math.round(tx + x * s) + 0.5;
      const seg = `M${X} 0V${h}`;
      if (isMajor(x)) maj += seg; else minor += seg;
    }
    for (let y = y0; y <= y1; y += st) {
      const Y = Math.round(ty - y * s) + 0.5;
      const seg = `M0 ${Y}H${w}`;
      if (isMajor(y)) maj += seg; else minor += seg;
    }
    const ox = Math.round(tx) + 0.5, oy = Math.round(ty) + 0.5;
    gGrid.innerHTML =
      `<path class="grid-minor" d="${minor}"/><path class="grid-major" d="${maj}"/>` +
      `<path class="axis-x" d="M0 ${oy}H${w}"/><path class="axis-y" d="M${ox} 0V${h}"/>`;
  }

  function apply(){
    gWorld.setAttribute('transform', `matrix(${s} 0 0 ${-s} ${tx} ${ty})`);
    drawGrid();
    for (const f of listeners) f();
  }
  const onChange = (f) => listeners.push(f);

  return {
    init, el, toScreen, toWorld, scale, zoomAt, zoomBy, fit, gridStep, onChange, isTyping,
    get svg(){ return svg; }, get world(){ return gWorld; }, get overlay(){ return gOverlay; },
  };
})();
