// ============================================================================
// Tools — what pointer input on the canvas does.
//   select  — click / Shift-click / frame to select (left-to-right frame
//             takes shapes fully inside, right-to-left any it touches),
//             drag to move (snaps the grabbed key point), drag handles to
//             resize, path vertices: drag, click the dot on an edge to
//             insert one
//   rect, circle, slot — drag (or click, click) between two points
//   hole    — click to place (kind from the tool options)
//   path    — click vertices; click the first one, Enter or double-click
//             to close; Backspace drops the last one
//   measure — click two points
// Shift = ortho (horizontal/vertical) while drawing and moving.
// Esc cancels what is in progress, then returns to select.
// ============================================================================
const Tools = (() => {
  const options = { layer: 'PHYSICAL', holeKind: 'B', slotD: 10 };
  let tool = 'select';
  let st = null;                 // in-progress gesture state
  let pointer = null;            // last world pointer position
  const listeners = [];
  const HANDLE_PX = 7, DRAG_PX = 3;

  const NAMES = {
    select: 'Выбор', rect: 'Прямоугольник', circle: 'Окружность', slot: 'Паз',
    hole: 'Отверстие', path: 'Контур', measure: 'Измерение',
  };

  function set(name){
    if (st && st.drawing) cancel();
    tool = name;
    st = null;
    Viewport.svg.dataset.tool = name;
    Canvas.setSnap(null);
    for (const f of listeners) f('tool');
  }
  const current = () => tool;
  const onChange = (f) => listeners.push(f);
  const notify = (what) => { for (const f of listeners) f(what); };

  function cancel(){
    if (st && st.kind === 'move' && st.started) Doc.cancel();
    if (st && st.kind === 'handle') Doc.cancel();
    st = null;
    Canvas.overlay();
  }

  const sp = (p) => Viewport.toScreen(p);
  const fmt = (n) => ShapeOps.round(n).toFixed(2).replace(/\.?0+$/, '');

  // ---------- Shapes from two points ----------
  function shapeFrom(kind, a, b, square){
    if (kind === 'rect') {
      let w = Math.abs(b.x - a.x), h = Math.abs(b.y - a.y);
      if (square) { w = h = Math.max(w, h); b = { x: a.x + Math.sign(b.x - a.x || 1) * w, y: a.y + Math.sign(b.y - a.y || 1) * h }; }
      return { type: 'rect', x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, w, h, layer: options.layer };
    }
    if (kind === 'circle') return { type: 'circle', x: a.x, y: a.y, d: 2 * Math.hypot(b.x - a.x, b.y - a.y), layer: options.layer };
    if (kind === 'slot') {
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      const s = { type: 'slot', x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, w: len + options.slotD, d: options.slotD, layer: options.layer };
      const ang = Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI;
      if (ang) s.angle = ang;
      return s;
    }
  }
  const nonEmpty = (s) => (s.type === 'rect' ? s.w > 0 && s.h > 0 : s.type === 'circle' ? s.d > 0 : s.w > s.d);

  function addShapes(list){
    let first;
    Doc.change(v => {
      first = v.shapes.length;
      for (const s of list) v.shapes.push(ShapeOps.normalize(s));
    });
    Doc.select(list.map((_, k) => first + k));
  }

  // ---------- Pointer handling ----------
  function handleAt(ev){
    const sel = Doc.selectedShapes();
    if (sel.length !== 1) return null;
    const r = Viewport.svg.getBoundingClientRect();
    const mx = ev.clientX - r.left, my = ev.clientY - r.top;
    let best = null, bd = HANDLE_PX;
    for (const h of ShapeOps.handles(sel[0])) {
      const p = sp(h);
      const d = Math.max(Math.abs(p.x - mx), Math.abs(p.y - my));
      if (d < bd || (d === bd && h.kind !== 'insert')) { bd = d; best = h; }
    }
    return best;
  }

  function down(ev){
    if (ev.button !== 0) return;
    const p = Viewport.toWorld(ev);
    Viewport.svg.setPointerCapture(ev.pointerId);
    if (!Doc.variant()) return;

    if (tool === 'select') return selectDown(ev, p);

    const q = Snap.snap(p, { from: st && st.a, ortho: ev.shiftKey && st && st.a });
    if (tool === 'hole') {
      addShapes([{ type: 'hole', x: q.x, y: q.y, kind: options.holeKind }]);
      return;
    }
    if (tool === 'rect' || tool === 'circle' || tool === 'slot') {
      if (st && st.a) return finishTwoPoint(q, ev.shiftKey);
      st = { drawing: true, a: q, b: q, downAt: { x: ev.clientX, y: ev.clientY } };
      return;
    }
    if (tool === 'path') {
      if (!st) st = { drawing: true, pts: [] };
      const first = st.pts[0];
      const qq = Snap.snap(p, { from: st.pts[st.pts.length - 1], ortho: ev.shiftKey, extra: first ? [{ ...first, kind: 'vertex' }] : [] });
      if (first && st.pts.length >= 3 && Math.hypot(qq.x - first.x, qq.y - first.y) < 1e-9) return finishPath();
      if (ev.detail === 2 && st.pts.length >= 3) return finishPath();
      st.pts.push({ x: qq.x, y: qq.y });
      Canvas.overlay();
      return;
    }
    if (tool === 'measure') {
      if (!st || st.b) st = { a: q, b: null };
      else st.b = q;
      Canvas.overlay();
    }
  }

  function finishTwoPoint(b, square){
    const s = shapeFrom(tool, st.a, b, square);
    st = null;
    if (s && nonEmpty(s)) addShapes([s]);
    Canvas.overlay();
  }

  function finishPath(){
    const pts = st.pts;
    st = null;
    if (pts.length < 3) { Canvas.overlay(); return; }
    const s = ShapeOps.makeCCW({ type: 'path', layer: options.layer, verts: pts.map(p => ({ x: p.x, y: p.y, bulge: 0 })) });
    addShapes([s]);
  }

  function selectDown(ev, p){
    const h = handleAt(ev);
    const sel = Doc.getSelection();
    if (h) {
      const i = sel[0];
      let orig = Doc.clone(Doc.shapes()[i]);
      Doc.begin();
      if (h.kind === 'insert') {
        Doc.live(v => ShapeOps.insertVertex(v.shapes[i], h.index, h));
        orig = Doc.clone(Doc.shapes()[i]);
        st = { kind: 'handle', i, orig, h: { kind: 'vertex', index: h.index + 1 }, start: p };
        Doc.select([i], { vertex: h.index + 1 });
      } else {
        st = { kind: 'handle', i, orig, h, start: p };
        if (h.kind === 'vertex') Doc.select([i], { vertex: h.index });
      }
      return;
    }
    const hit = Canvas.hit(p);
    if (hit != null) {
      if (ev.shiftKey) {
        Doc.select(sel.includes(hit) ? sel.filter(i => i !== hit) : [...sel, hit]);
        return;
      }
      if (!sel.includes(hit)) Doc.select([hit]);
      // anchor: the grabbed shapes' key point nearest the pointer, so the
      // moved geometry lands exactly on snap targets
      const tol = 10 / Viewport.scale();
      let anchor = null, bd = tol;
      for (const i of Doc.getSelection()) {
        for (const k of ShapeOps.snapPoints(Doc.shapes()[i])) {
          const d = Math.hypot(k.x - p.x, k.y - p.y);
          if (d < bd) { bd = d; anchor = { x: k.x, y: k.y }; }
        }
      }
      st = { kind: 'move', start: p, anchor, downAt: { x: ev.clientX, y: ev.clientY }, started: false,
             origs: Doc.getSelection().map(i => [i, Doc.clone(Doc.shapes()[i])]) };
      return;
    }
    st = { kind: 'frame', a: p, b: p, add: ev.shiftKey ? Doc.getSelection() : [] };
    if (!ev.shiftKey) Doc.select([]);
  }

  function move(ev){
    const p = Viewport.toWorld(ev);
    pointer = p;
    notify('pointer');
    if (!Doc.variant()) return;

    if (tool === 'select') {
      if (!st) { Canvas.setSnap(null); return; }
      if (st.kind === 'frame') { st.b = p; Canvas.overlay(); return; }
      if (st.kind === 'handle') {
        const q = Snap.snap(p, { exclude: new Set([st.i]) });
        Canvas.setSnap(q);
        const ns = ShapeOps.dragHandle(st.orig, st.h, q);
        Doc.live(v => { v.shapes[st.i] = ns; });
        return;
      }
      if (st.kind === 'move') {
        if (!st.started) {
          if (Math.hypot(ev.clientX - st.downAt.x, ev.clientY - st.downAt.y) < DRAG_PX) return;
          st.started = true;
          Doc.begin();
        }
        const exclude = new Set(st.origs.map(([i]) => i));
        let dx, dy;
        if (st.anchor) {
          const q = Snap.snap({ x: st.anchor.x + p.x - st.start.x, y: st.anchor.y + p.y - st.start.y },
            { exclude, from: st.anchor, ortho: ev.shiftKey });
          Canvas.setSnap(q);
          dx = q.x - st.anchor.x; dy = q.y - st.anchor.y;
        } else {
          const step = Snap.settings.grid ? Snap.settings.step : 0;
          const r = (v) => (step ? Math.round(v / step) * step : v);
          dx = r(p.x - st.start.x); dy = r(p.y - st.start.y);
          if (ev.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
        }
        Doc.live(v => {
          for (const [i, o] of st.origs) v.shapes[i] = ShapeOps.move(Doc.clone(o), dx, dy);
        });
        return;
      }
      return;
    }

    const from = st && (st.a || (st.pts && st.pts[st.pts.length - 1]));
    const first = st && st.pts && st.pts[0];
    const q = Snap.snap(p, { from, ortho: ev.shiftKey && !!from, extra: first ? [{ ...first, kind: 'vertex' }] : [] });
    Canvas.setSnap(q);
    if (st && st.a && st.drawing) { st.b = q; st.square = ev.shiftKey; }
    if (st && tool === 'measure' && !st.b) st.cur = q;
    if (st && tool === 'path') st.cur = q;
    Canvas.overlay();
  }

  function up(ev){
    if (!st) return;
    if (tool === 'select') {
      if (st.kind === 'frame') {
        const { a, b, add } = st;
        const lr = b.x >= a.x; // left-to-right: fully inside; right-to-left: touching
        const box = { minX: Math.min(a.x, b.x), maxX: Math.max(a.x, b.x), minY: Math.min(a.y, b.y), maxY: Math.max(a.y, b.y) };
        const picked = [];
        if (box.maxX - box.minX > 1e-9 || box.maxY - box.minY > 1e-9) {
          for (const { i, polys } of Canvas.hitCache()) {
            const pts = polys.flat();
            const inBox = (q) => q.x >= box.minX && q.x <= box.maxX && q.y >= box.minY && q.y <= box.maxY;
            if (lr ? pts.every(inBox) : pts.some(inBox)) picked.push(i);
          }
        }
        st = null;
        Doc.select([...add, ...picked]);
        Canvas.overlay();
        return;
      }
      if (st.kind === 'move') { if (st.started) Doc.end(); st = null; Canvas.setSnap(null); return; }
      if (st.kind === 'handle') { Doc.end(); st = null; Canvas.setSnap(null); return; }
    }
    if ((tool === 'rect' || tool === 'circle' || tool === 'slot') && st.a) {
      const moved = Math.hypot(ev.clientX - st.downAt.x, ev.clientY - st.downAt.y) >= DRAG_PX;
      if (moved && st.b) finishTwoPoint(st.b, ev.shiftKey);
      // a click without a drag waits for the second click
    }
  }

  // ---------- Overlay ----------
  function overlay(){
    if (!st) return '';
    if (tool === 'select' && st.kind === 'frame') {
      const a = sp(st.a), b = sp(st.b);
      const cls = st.b.x >= st.a.x ? 'frame' : 'frame crossing';
      return `<rect class="${cls}" x="${Math.min(a.x, b.x)}" y="${Math.min(a.y, b.y)}" width="${Math.abs(a.x - b.x)}" height="${Math.abs(a.y - b.y)}"/>`;
    }
    if ((tool === 'rect' || tool === 'circle' || tool === 'slot') && st.a && st.b) {
      const s = shapeFrom(tool, st.a, st.b, st.square);
      const info = tool === 'rect' ? `${fmt(s.w)} × ${fmt(s.h)}` : tool === 'circle' ? `Ø${fmt(s.d)}` : `${fmt(s.w)} × ${fmt(s.d)}`;
      const b = sp(st.b);
      return (nonEmpty(s) ? Canvas.ghostMarkup([s]) : '') + label(b.x + 12, b.y - 10, info);
    }
    if (tool === 'path' && st.pts) {
      const pts = [...st.pts, ...(st.cur ? [st.cur] : [])].map(sp);
      let out = `<polyline class="ghost-line" points="${pts.map(q => `${q.x},${q.y}`).join(' ')}"/>`;
      for (const q of st.pts.map(sp)) out += `<rect class="handle" x="${q.x - 3}" y="${q.y - 3}" width="6" height="6"/>`;
      if (st.cur && st.pts.length) {
        const last = st.pts[st.pts.length - 1], c = sp(st.cur);
        out += label(c.x + 12, c.y - 10, `${fmt(Math.hypot(st.cur.x - last.x, st.cur.y - last.y))}`);
      }
      return out;
    }
    if (tool === 'measure' && st.a) {
      const b = st.b || st.cur;
      if (!b) return '';
      const A = sp(st.a), B = sp(b);
      const dx = b.x - st.a.x, dy = b.y - st.a.y;
      return `<line class="measure" x1="${A.x}" y1="${A.y}" x2="${B.x}" y2="${B.y}"/>` +
        `<path class="measure-dim" d="M${A.x} ${A.y}H${B.x}V${B.y}"/>` +
        label((A.x + B.x) / 2 + 10, (A.y + B.y) / 2 - 10,
          `${fmt(Math.hypot(dx, dy))}   Δx ${fmt(dx)}   Δy ${fmt(dy)}`);
    }
    return '';
  }
  function label(x, y, text){
    const w = text.length * 7 + 10;
    return `<g class="tip"><rect x="${x - 4}" y="${y - 13}" width="${w}" height="18" rx="3"/><text x="${x + 1}" y="${y}">${Canvas.esc(text)}</text></g>`;
  }

  // ---------- Keys handled while a tool is active ----------
  function key(ev){
    if (ev.key === 'Escape') {
      if (st) { cancel(); return true; }
      if (tool !== 'select') { set('select'); return true; }
      if (Doc.getVertex() != null) { Doc.select(Doc.getSelection()); return true; }
      Doc.select([]);
      return true;
    }
    if (tool === 'path' && st && st.pts) {
      if (ev.key === 'Enter') { finishPath(); return true; }
      if (ev.key === 'Backspace') { st.pts.pop(); if (!st.pts.length) st = null; Canvas.overlay(); return true; }
    }
    return false;
  }

  function init(){
    const svg = Viewport.svg;
    svg.addEventListener('pointerdown', down);
    svg.addEventListener('pointermove', move);
    svg.addEventListener('pointerup', up);
    svg.addEventListener('pointerleave', () => { pointer = null; notify('pointer'); });
    Canvas.setToolOverlay(overlay);
    set('select');
  }

  return { init, set, current, onChange, key, options, NAMES, cancel, get pointer(){ return pointer; }, get state(){ return st; } };
})();
