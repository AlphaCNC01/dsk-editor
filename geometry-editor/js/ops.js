// ============================================================================
// Ops — commands on the selection or the whole variant, each one undo
// step: delete, duplicate, copy/paste, nudge, move by, mirror, rotate,
// array, align, convert to path, move the origin, path vertex edits.
// Errors are thrown as Error with a Russian message for the status bar.
// ============================================================================
const Ops = (() => {
  let clipboard = [];

  const sel = () => Doc.getSelection();
  function need(){ if (!sel().length) throw new Error('Ничего не выделено'); }

  // Applies fn(shape) to each selected shape (copy=true: to copies,
  // appended and selected instead).
  function eachSelected(fn, { copy = false } = {}){
    need();
    const idx = sel();
    let added = [];
    Doc.change(v => {
      for (const i of idx) {
        if (copy) { v.shapes.push(fn(Doc.clone(v.shapes[i]))); added.push(v.shapes.length - 1); }
        else v.shapes[i] = fn(v.shapes[i]);
      }
    });
    if (copy) Doc.select(added);
  }

  const selBounds = () => ShapeOps.boundsOf(Doc.selectedShapes());

  function remove(){
    const v = Doc.getVertex();
    if (v != null) return removeVertex();
    need();
    const drop = new Set(sel());
    Doc.change(vr => { vr.shapes = vr.shapes.filter((_, i) => !drop.has(i)); });
    Doc.select([]);
  }

  function duplicate(){ eachSelected(s => ShapeOps.move(s, Snap.settings.step * 5, -Snap.settings.step * 5), { copy: true }); }

  function copy(){ need(); clipboard = Doc.clone(Doc.selectedShapes()); return clipboard.length; }
  function cut(){ copy(); remove(); }
  function paste(){
    if (!clipboard.length) throw new Error('Буфер пуст');
    let first;
    Doc.change(v => { first = v.shapes.length; v.shapes.push(...Doc.clone(clipboard)); });
    Doc.select(clipboard.map((_, k) => first + k));
  }

  function moveBy(dx, dy){ eachSelected(s => ShapeOps.move(s, dx, dy)); }

  function selectAll(){ Doc.select(Doc.shapes().map((_, i) => i)); }

  // pivot: 'sel' = centre of the selection, 'origin' = (0,0)
  function pivotOf(pivot){ return pivot === 'origin' ? { x: 0, y: 0 } : ShapeOps.center(selBounds()); }

  function mirror(axis, { pivot = 'sel', copy = false } = {}){
    need();
    const c = pivotOf(pivot);
    eachSelected(s => ShapeOps.mirror(s, axis, c), { copy });
  }

  function rotate(deg, { pivot = 'sel', copy = false } = {}){
    need();
    const c = pivotOf(pivot);
    eachSelected(s => ShapeOps.rotate(s, deg, c), { copy });
  }

  // Linear / grid array: nx columns step dx, ny rows step dy; the
  // selection is the first cell.
  function array(nx, dx, ny, dy){
    need();
    nx = Math.max(1, Math.round(nx)); ny = Math.max(1, Math.round(ny));
    if (nx * ny > 500) throw new Error('Слишком много копий');
    const base = Doc.clone(Doc.selectedShapes());
    const added = [];
    Doc.change(v => {
      for (let iy = 0; iy < ny; iy++) for (let ix = 0; ix < nx; ix++) {
        if (!ix && !iy) continue;
        for (const s of base) { v.shapes.push(ShapeOps.move(Doc.clone(s), ix * dx, iy * dy)); added.push(v.shapes.length - 1); }
      }
    });
    Doc.select([...sel(), ...added]);
  }

  // Aligns each selected shape's bounds to the selection's bounds (or to
  // the origin when only one shape is selected). edge: left, cx, right,
  // bottom, cy, top.
  function align(edge){
    need();
    const one = sel().length === 1;
    const B = one ? { minX: 0, maxX: 0, minY: 0, maxY: 0 } : selBounds();
    eachSelected(s => {
      const b = ShapeOps.bounds(s);
      const d = {
        left: [B.minX - b.minX, 0], right: [B.maxX - b.maxX, 0], cx: [(B.minX + B.maxX - b.minX - b.maxX) / 2, 0],
        bottom: [0, B.minY - b.minY], top: [0, B.maxY - b.maxY], cy: [0, (B.minY + B.maxY - b.minY - b.maxY) / 2],
      }[edge];
      return ShapeOps.move(s, d[0], d[1]);
    });
  }

  function toPath(){
    need();
    if (Doc.selectedShapes().every(s => s.type === 'path' || s.type === 'hole')) throw new Error('Нечего преобразовывать: выделены контуры или отверстия');
    eachSelected(s => ShapeOps.toPath(s));
  }

  // Moves the whole variant so (0,0) lands on point `to` of its bounds
  // ('tl','t','tr','l','c','r','bl','b','br') or, with to='sel', on the
  // centre of the selection.
  function setOrigin(to){
    const v = Doc.variant();
    if (!v || !v.shapes.length) throw new Error('Нет фигур');
    let p;
    if (to === 'sel') { need(); p = ShapeOps.center(selBounds()); }
    else {
      const b = ShapeOps.boundsOf(v.shapes);
      const fx = { l: 0, c: 0.5, r: 1 }, fy = { b: 0, c: 0.5, t: 1 };
      const h = to.length === 2 ? to[1] : (to === 't' || to === 'b' ? 'c' : to);
      const vv = to.length === 2 ? to[0] : (to === 'l' || to === 'r' ? 'c' : to);
      p = { x: b.minX + (b.maxX - b.minX) * fx[h], y: b.minY + (b.maxY - b.minY) * fy[vv] };
    }
    Doc.change(vr => {
      vr.shapes = vr.shapes.map(s => ShapeOps.move(s, -p.x, -p.y));
      for (const n of vr.cableNodes || (vr.cableNode ? [vr.cableNode] : [])) { n.x = ShapeOps.round(n.x - p.x); n.y = ShapeOps.round(n.y - p.y); }
    });
    return p;
  }

  // ---------- Path vertices ----------
  function vertexShape(){
    const s = Doc.selectedShapes();
    if (s.length !== 1 || s[0].type !== 'path') throw new Error('Выделите один контур');
    return sel()[0];
  }
  function removeVertex(){
    const i = vertexShape(), k = Doc.getVertex();
    if (Doc.shapes()[i].verts.length <= 2) throw new Error('У контура должно остаться хотя бы 2 вершины');
    Doc.change(v => { v.shapes[i].verts.splice(k, 1); });
    Doc.select([i]);
  }
  function filletVertex(r){
    const i = vertexShape(), k = Doc.getVertex();
    if (k == null) throw new Error('Выберите вершину');
    Doc.change(v => { ShapeOps.filletVertex(v.shapes[i], k, r); });
    Doc.select([i], { vertex: k });
  }
  function reversePath(){
    const i = vertexShape();
    Doc.change(v => { v.shapes[i].verts = Geo.reverseContour(v.shapes[i].verts); });
  }

  // Reorders: moves the selection to the end (drawn on top) or start.
  function order(toEnd){
    need();
    const pick = new Set(sel());
    let newSel;
    Doc.change(v => {
      const a = v.shapes.filter((_, i) => pick.has(i)), b = v.shapes.filter((_, i) => !pick.has(i));
      v.shapes = toEnd ? [...b, ...a] : [...a, ...b];
      newSel = toEnd ? a.map((_, k) => b.length + k) : a.map((_, k) => k);
    });
    Doc.select(newSel);
  }

  return {
    remove, duplicate, copy, cut, paste, moveBy, selectAll, mirror, rotate, array, align, toPath,
    setOrigin, removeVertex, filletVertex, reversePath, order,
  };
})();
