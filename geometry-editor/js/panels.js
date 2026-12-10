// ============================================================================
// Panels — the right-hand column: shape list, properties of the
// selection, operations, variant and element metadata, layer visibility.
// Each panel is rebuilt from Doc on change; number fields accept simple
// arithmetic ("120/2+5") and commit on Enter / leaving the field.
// ============================================================================
const Panels = (() => {
  const $ = (id) => document.getElementById(id);
  let status = () => {};

  // ---------- DOM helpers ----------
  function h(tag, attrs = {}, ...kids){
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (k === 'class') e.className = v;
      else if (k === 'value') e.value = v;
      else if (k === 'checked') e.checked = v;
      else e.setAttribute(k, v === true ? '' : v);
    }
    for (const c of kids.flat()) if (c != null && c !== false) e.append(c.nodeType ? c : String(c));
    return e;
  }
  const fmt = (n) => (Number.isFinite(n) ? String(parseFloat(n.toFixed(4))) : '');

  function evalNum(text){
    const t = String(text).replace(/,/g, '.').trim();
    if (!/^[-+*/().\d\s eE]+$/.test(t)) throw new Error(`«${text}» — не число`);
    const v = Function(`"use strict"; return (${t});`)();
    if (!Number.isFinite(v)) throw new Error(`«${text}» — не число`);
    return v;
  }

  // Runs an edit, reporting errors in the status bar.
  function run(fn){
    try { const msg = fn(); if (typeof msg === 'string') status(msg); }
    catch (e) { status(e.message, true); }
  }

  // Number input bound to get/set; key keeps focus across rebuilds.
  function num(label, value, set, { key, title, step } = {}){
    const input = h('input', { type: 'text', class: 'num', value: fmt(value), 'data-key': key || label, title });
    input.addEventListener('change', () => run(() => set(evalNum(input.value))));
    input.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') input.blur();
      if ((ev.key === 'ArrowUp' || ev.key === 'ArrowDown') && step !== 0) {
        ev.preventDefault();
        const d = (step || Snap.settings.step) * (ev.shiftKey ? 10 : 1) * (ev.key === 'ArrowUp' ? 1 : -1);
        run(() => set(ShapeOps.round(evalNum(input.value || '0') + d)));
      }
    });
    return h('label', { class: 'f' }, h('span', {}, label), input);
  }
  function text(label, value, set, { key, multiline, placeholder, mono } = {}){
    const input = multiline
      ? h('textarea', { rows: 4, 'data-key': key || label, placeholder, class: mono ? 'mono' : null }, value || '')
      : h('input', { type: 'text', value: value || '', 'data-key': key || label, placeholder, class: mono ? 'mono' : null });
    input.addEventListener('change', () => run(() => set(input.value)));
    return h('label', { class: 'f wide' }, h('span', {}, label), input);
  }
  function select(label, value, options, set, { key } = {}){
    const s = h('select', { 'data-key': key || label },
      options.map(o => h('option', { value: o.value, selected: o.value === value ? true : null }, o.label)));
    s.addEventListener('change', () => run(() => set(s.value)));
    return h('label', { class: 'f' }, h('span', {}, label), s);
  }
  const btn = (label, onclick, title, cls) => h('button', { class: 'btn' + (cls ? ' ' + cls : ''), title, onclick: () => run(onclick) }, label);

  // Rebuilds a panel body, keeping the focused field focused.
  function fill(id, ...kids){
    const host = $(id);
    const active = document.activeElement;
    const key = active && host.contains(active) && active.dataset.key;
    const sel = key && 'selectionStart' in active ? [active.selectionStart, active.selectionEnd] : null;
    host.replaceChildren(...kids.flat().filter(Boolean));
    if (key) {
      const again = host.querySelector(`[data-key="${CSS.escape(key)}"]`);
      if (again) { again.focus(); if (sel) try { again.setSelectionRange(...sel); } catch (e) {} }
    }
  }

  const layerOptions = () => Layers.all().filter(l => !l.cnc && l.name !== 'DIMENSIONS' && l.name !== 'OUTLINE')
    .map(l => ({ value: l.name, label: l.name }));
  function layerSelect(value, set, key = 'layer'){
    const opts = layerOptions();
    if (value && !opts.some(o => o.value === value)) opts.unshift({ value, label: `${value} (неизвестный)` });
    return select('Слой', value, opts, set, { key });
  }

  // ---------- Shape list ----------
  const TYPE_LABEL = { rect: 'прямоуг.', circle: 'окружн.', slot: 'паз', hole: 'отверст.', path: 'контур' };
  function summary(s){
    switch (s.type) {
      case 'rect': return `${fmt(s.w)}×${fmt(s.h)}${s.r ? ` R${fmt(s.r)}` : ''}`;
      case 'circle': return `Ø${fmt(s.d)}`;
      case 'slot': return `${fmt(s.w)}×${fmt(s.d)}`;
      case 'hole': return `${s.kind} (${fmt(s.x)}; ${fmt(s.y)})`;
      case 'path': return `${s.verts.length} верш.`;
    }
    return '';
  }
  function colorOf(s){
    const l = Layers.get(Shapes.layersOf(s)[0]);
    return (l && l.style && l.style.stroke) || '#ff3b6b';
  }

  function renderList(){
    const shapes = Doc.shapes();
    const sel = new Set(Doc.getSelection());
    $('shapeCount').textContent = shapes.length ? `(${shapes.length})` : '';
    fill('shapeList', shapes.length ? shapes.map((s, i) => h('div', {
      class: 'row' + (sel.has(i) ? ' sel' : ''),
      onclick: (ev) => {
        const cur = Doc.getSelection();
        if (ev.ctrlKey || ev.metaKey) Doc.select(cur.includes(i) ? cur.filter(k => k !== i) : [...cur, i]);
        else if (ev.shiftKey && cur.length) {
          const a = Math.min(cur[cur.length - 1], i), b = Math.max(cur[cur.length - 1], i);
          Doc.select([...cur, ...Array.from({ length: b - a + 1 }, (_, k) => a + k)]);
        } else Doc.select([i]);
      },
    },
      h('i', { class: 'dot', style: `background:${colorOf(s)}` }),
      h('span', { class: 'n' }, i + 1),
      h('span', { class: 't' }, TYPE_LABEL[s.type] || s.type),
      h('span', { class: 'name' }, s.name || summary(s)),
      s.name ? h('span', { class: 'sum' }, summary(s)) : null,
    )) : h('div', { class: 'empty' }, 'Фигур нет — нарисуйте инструментами слева или импортируйте SVG'));
    const row = $('shapeList').querySelector('.row.sel');
    if (row) row.scrollIntoView({ block: 'nearest' });
  }

  // ---------- Properties ----------
  // Edits one property of the single selected shape.
  function setter(i, field){
    return (val) => Doc.change(v => {
      const s = v.shapes[i];
      if (val === '' || val == null) delete s[field]; else s[field] = val;
      ShapeOps.normalize(s);
    });
  }

  function vertexTable(i, s){
    const vtx = Doc.getVertex();
    const rows = s.verts.map((v, k) => {
      const set = (f) => (val) => Doc.change(vr => { vr.shapes[i].verts[k][f] = val; ShapeOps.normalize(vr.shapes[i]); });
      const cell = (f, val) => {
        const inp = h('input', { type: 'text', class: 'num', value: fmt(val), 'data-key': `v${k}${f}` });
        inp.addEventListener('change', () => run(() => set(f)(evalNum(inp.value))));
        inp.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') inp.blur(); });
        inp.addEventListener('focus', () => { if (Doc.getVertex() !== k) Doc.select([i], { vertex: k }); });
        return h('td', {}, inp);
      };
      return h('tr', { class: k === vtx ? 'sel' : null },
        h('td', { class: 'n', onclick: () => Doc.select([i], { vertex: k }) }, k + 1),
        cell('x', v.x), cell('y', v.y), cell('bulge', v.bulge || 0));
    });
    let r = 5;
    const fillet = h('input', { type: 'text', class: 'num', value: '5', 'data-key': 'filletR' });
    fillet.addEventListener('change', () => { try { r = evalNum(fillet.value); } catch (e) {} });
    return [
      h('div', { class: 'vtable' }, h('table', {},
        h('thead', {}, h('tr', {}, h('th', {}, '#'), h('th', {}, 'x'), h('th', {}, 'y'), h('th', { title: 'tan(угол дуги / 4): 0 — прямая, 1 — полуокружность, + против часовой' }, 'bulge'))),
        h('tbody', {}, rows))),
      h('div', { class: 'hint' }, 'Вершины тянутся мышью; точка на середине ребра добавляет вершину; Delete удаляет выбранную.'),
      h('div', { class: 'row-btns' },
        h('label', { class: 'f inline' }, h('span', {}, 'R'), fillet),
        btn('Скруглить вершину', () => { r = evalNum(fillet.value); Ops.filletVertex(r); }, 'Скругляет выбранную вершину между двумя прямыми рёбрами'),
        btn('Развернуть обход', () => Ops.reversePath())),
    ];
  }

  function renderProps(){
    const idx = Doc.getSelection();
    const shapes = Doc.shapes();
    if (!Doc.variant()) return fill('props', h('div', { class: 'empty' }, 'Элемент не открыт'));
    if (!idx.length) {
      const b = ShapeOps.boundsOf(shapes);
      return fill('props', h('div', { class: 'empty' }, b
        ? `Габарит варианта: ${fmt(b.maxX - b.minX)} × ${fmt(b.maxY - b.minY)} (X ${fmt(b.minX)}…${fmt(b.maxX)}, Y ${fmt(b.minY)}…${fmt(b.maxY)})`
        : 'Пусто'), h('div', { class: 'hint' }, 'Выделите фигуру на холсте или в списке.'));
    }
    const b = ShapeOps.boundsOf(Doc.selectedShapes());
    const boundsLine = b ? h('div', { class: 'hint' },
      `Габарит: ${fmt(b.maxX - b.minX)} × ${fmt(b.maxY - b.minY)}; X ${fmt(b.minX)}…${fmt(b.maxX)}, Y ${fmt(b.minY)}…${fmt(b.maxY)}`) : null;

    if (idx.length > 1) {
      const sel = Doc.selectedShapes();
      const layers = [...new Set(sel.filter(s => s.type !== 'hole').map(s => s.layer))];
      return fill('props', h('div', { class: 'empty' }, `Выделено фигур: ${idx.length}`), boundsLine,
        layers.length ? layerSelect(layers.length === 1 ? layers[0] : '', (val) => Doc.change(v => {
          for (const i of idx) if (v.shapes[i].type !== 'hole') v.shapes[i].layer = val;
        }), 'multiLayer') : null);
    }

    const i = idx[0], s = shapes[i];
    const set = (f) => setter(i, f);
    const fields = [
      h('div', { class: 'ptitle' }, `${i + 1}. ${TYPE_LABEL[s.type] || s.type}`),
      text('Имя', s.name, (val) => set('name')(val.trim() || null), { key: 'name', placeholder: 'необязательно, для чертежа' }),
    ];
    const grid = [];
    if (s.type !== 'path') grid.push(num('x', s.x, set('x')), num('y', s.y, set('y')));
    if (s.type === 'rect') grid.push(num('w', s.w, set('w'), { title: 'ширина' }), num('h', s.h, set('h'), { title: 'высота' }),
      num('r', s.r || 0, (val) => set('r')(val || null), { title: 'радиус скругления углов' }),
      num('угол', s.angle || 0, (val) => set('angle')(val || null), { key: 'angle', step: 15 }));
    if (s.type === 'circle') grid.push(num('d', s.d, set('d'), { title: 'диаметр' }));
    if (s.type === 'slot') grid.push(num('w', s.w, set('w'), { title: 'длина целиком' }), num('d', s.d, set('d'), { title: 'ширина = диаметр концов' }),
      num('угол', s.angle || 0, (val) => set('angle')(val || null), { key: 'angle', step: 15 }));
    if (s.type === 'hole') {
      grid.push(select('Вид', s.kind, Object.entries(Holes.KINDS).map(([k, d]) => ({ value: k, label: `${k}: Ø${d.holeDia}, зенк. Ø${d.csDia}` })), set('kind'), { key: 'kind' }));
    }
    fields.push(h('div', { class: 'grid2' }, grid));
    if (s.type === 'hole') {
      const k = Holes.KINDS[s.kind];
      fields.push(h('div', { class: 'hint' }, k ? `Слои: ${k.holeLayer} (Ø${k.holeDia}) + ${k.csLayer} (Ø${k.csDia}) — задаются видом отверстия (js/core/holes.js)` : ''));
    } else {
      fields.push(layerSelect(s.layer, set('layer')));
    }
    fields.push(boundsLine);
    if (s.type === 'path') fields.push(...vertexTable(i, s));
    fill('props', fields);
  }

  // ---------- Operations ----------
  const opState = { dx: 0, dy: 0, angle: 90, pivot: 'sel', copy: false, nx: 2, adx: 10, ny: 1, ady: 0 };
  function opNum(label, key){
    const input = h('input', { type: 'text', class: 'num', value: fmt(opState[key]), 'data-key': 'op' + key });
    input.addEventListener('change', () => run(() => { opState[key] = evalNum(input.value); }));
    return h('label', { class: 'f inline' }, h('span', {}, label), input);
  }
  function renderOps(){
    const any = Doc.getSelection().length > 0;
    const one = Doc.getSelection().length === 1;
    const opt = { pivot: opState.pivot, copy: opState.copy };
    const pivotSel = h('select', { 'data-key': 'pivot', onchange: (e) => { opState.pivot = e.target.value; } },
      h('option', { value: 'sel', selected: opState.pivot === 'sel' ? true : null }, 'вокруг центра выделения'),
      h('option', { value: 'origin', selected: opState.pivot === 'origin' ? true : null }, 'вокруг (0,0)'));
    const copyBox = h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: opState.copy, onchange: (e) => { opState.copy = e.target.checked; } }), 'копией');
    const origin = h('div', { class: 'origin-grid', title: 'Сдвинуть весь вариант так, чтобы (0,0) оказался в этой точке габарита' },
      ['tl', 't', 'tr', 'l', 'c', 'r', 'bl', 'b', 'br'].map(p => h('button', { class: 'btn', onclick: () => run(() => { const q = Ops.setOrigin(p); return `0,0 перенесён в (${fmt(q.x)}; ${fmt(q.y)})`; }) },
        { tl: '↖', t: '↑', tr: '↗', l: '←', c: '●', r: '→', bl: '↙', b: '↓', br: '↘' }[p])));
    fill('ops',
      any ? [
        h('div', { class: 'row-btns' },
          btn('Дублировать', () => Ops.duplicate(), 'Ctrl+D'), btn('Удалить', () => Ops.remove(), 'Delete'),
          btn('В контур', () => Ops.toPath(), 'Превратить в контур из вершин, чтобы править вершины'),
          btn('Наверх', () => Ops.order(true), 'В конец списка — рисуется поверх'), btn('Вниз', () => Ops.order(false))),
        h('div', { class: 'row-btns' }, opNum('Δx', 'dx'), opNum('Δy', 'dy'), btn('Сдвинуть', () => Ops.moveBy(opState.dx, opState.dy))),
        h('div', { class: 'row-btns' }, pivotSel, copyBox),
        h('div', { class: 'row-btns' }, opNum('°', 'angle'), btn('Повернуть', () => Ops.rotate(opState.angle, opt), 'Против часовой стрелки'),
          btn('⇄', () => Ops.mirror('x', opt), 'Зеркально слева направо'), btn('⇅', () => Ops.mirror('y', opt), 'Зеркально сверху вниз')),
        h('div', { class: 'row-btns' }, opNum('шт. X', 'nx'), opNum('шаг', 'adx'), opNum('шт. Y', 'ny'), opNum('шаг', 'ady'),
          btn('Массив', () => Ops.array(opState.nx, opState.adx, opState.ny, opState.ady), 'Копии выделения с шагом по X и Y')),
        h('div', { class: 'row-btns', title: one ? 'Одна фигура выравнивается по осям (0,0)' : 'По габариту выделения' },
          h('span', { class: 'lbl' }, one ? 'К осям:' : 'Выровнять:'),
          btn('⇤', () => Ops.align('left'), 'По левому краю'), btn('↔', () => Ops.align('cx'), 'По центру по X'), btn('⇥', () => Ops.align('right'), 'По правому краю'),
          btn('⤓', () => Ops.align('bottom'), 'По низу'), btn('↕', () => Ops.align('cy'), 'По центру по Y'), btn('⤒', () => Ops.align('top'), 'По верху')),
      ] : h('div', { class: 'hint' }, 'Операции над фигурами появятся, когда что-нибудь выделено.'),
      h('div', { class: 'sub' }, 'Начало координат (0,0) варианта'),
      h('div', { class: 'row-btns' }, origin,
        h('div', { class: 'hint' }, '(0,0) — точка привязки элемента к столешнице. Кнопки сдвигают все фигуры варианта.',
          any ? h('div', {}, btn('В центр выделения', () => { const q = Ops.setOrigin('sel'); return `0,0 перенесён в (${fmt(q.x)}; ${fmt(q.y)})`; })) : null)),
    );
  }

  // ---------- Variant / element ----------
  const VARIANT_KNOWN = ['sku', 'label', 'supplierSku', 'supplierMark', 'notes', 'shapes'];
  function extrasOf(obj, known){
    const out = {};
    for (const [k, v] of Object.entries(obj)) if (!known.includes(k)) out[k] = v;
    return out;
  }
  function jsonField(label, value, set, key){
    const array = Array.isArray(value);
    const has = value && Object.keys(value).length;
    return text(label, has ? JSON.stringify(value, null, 1).replace(/\n\s*/g, ' ') : '', (t) => {
      const parsed = t.trim() ? JSON.parse(t) : (array ? [] : {});
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed) !== array) throw new Error(array ? 'Нужен массив [ ... ]' : 'Нужен объект { ... }');
      set(parsed);
    }, { key, multiline: true, mono: true, placeholder: array
      ? '[ { "key": "spacing", "label": "…", "default": 400, "drives": [ { "shape": "…", "field": "y" } ] } ]'
      : '{ "cableNode": { "x": 0, "y": 0, "dir": { "x": 0, "y": 1 } } }' });
  }

  function renderVariant(){
    const v = Doc.variant(), d = Doc.def(), key = Doc.variantName();
    if (!v) return fill('variantPanel', h('div', { class: 'empty' }, '—'));
    const setV = (f) => (val) => Doc.change(vr => { if (val === '' && f !== 'sku' && f !== 'label') vr[f] = ''; else vr[f] = val; });
    fill('variantPanel',
      h('div', { class: 'grid2' },
        text('Ключ', key, (val) => {
          val = val.trim();
          if (!val || val === key) return;
          if (d.variants[val]) throw new Error(`Вариант «${val}» уже есть`);
          if (!confirm(`Ключ варианта хранится в сохранённых проектах (.json). Проекты с «${key}» перестанут его находить. Переименовать в «${val}»?`)) return;
          Doc.renameVariant(key, val);
        }, { key: 'vkey' }),
        h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: d.defaultVariant === key,
          onchange: (e) => run(() => Doc.change((vr, df) => { if (e.target.checked) df.defaultVariant = key; })) }), 'по умолчанию')),
      text('Артикул (sku)', v.sku, setV('sku'), { key: 'sku' }),
      text('Название', v.label, setV('label'), { key: 'label' }),
      h('div', { class: 'grid2' },
        text('Артикул поставщика', v.supplierSku, setV('supplierSku'), { key: 'supplierSku' }),
        text('Маркировка', v.supplierMark, setV('supplierMark'), { key: 'supplierMark' })),
      text('Заметки варианта', v.notes, (val) => Doc.change(vr => { if (val.trim()) vr.notes = val; else delete vr.notes; }), { key: 'vnotes', multiline: true }),
      jsonField('Прочие поля (JSON)', extrasOf(v, VARIANT_KNOWN), (obj) => Doc.change(vr => {
        for (const k of Object.keys(vr)) if (!VARIANT_KNOWN.includes(k)) delete vr[k];
        const shapes = vr.shapes; delete vr.shapes;
        Object.assign(vr, obj); vr.shapes = shapes;
      }), 'vextra'),
    );
  }

  function renderElement(){
    const e = Doc.current();
    if (!e) return fill('elementPanel', h('div', { class: 'empty' }, '—'));
    const d = e.def;
    fill('elementPanel',
      h('div', { class: 'grid2' },
        h('label', { class: 'f wide' }, h('span', {}, 'id'), h('input', { type: 'text', value: d.id, disabled: true })),
        text('paramsKey', d.paramsKey, (val) => Doc.change((v, df) => { if (val.trim()) df.paramsKey = val.trim(); else delete df.paramsKey; }), { key: 'paramsKey', placeholder: 'ключ в проекте, напр. usbHubs' })),
      h('div', { class: 'hint' }, `Файл: ${e.file}${e.isNew ? ' (новый, ещё не сохранён)' : ''}`),
      text('Заметки элемента', d.notes, (val) => Doc.change((v, df) => { df.notes = val; }), { key: 'notes', multiline: true }),
      d.paramsKey ? jsonField('ui — секция в панели приложения (JSON)', d.ui || {}, (obj) => Doc.change((v, df) => {
        if (Object.keys(obj).length) df.ui = obj; else delete df.ui;
      }), 'ui') : null,
      d.paramsKey ? h('div', { class: 'hint' }, 'ui: { label, addLabel, defaults: { anchor, insetX, insetY } } — если у элемента нет ручного менеджера в js/ui/element-managers.js.') : null,
      d.paramsKey ? jsonField('params — параметры экземпляра (JSON)', d.params || [], (arr) => Doc.change((v, df) => {
        if (!Array.isArray(arr)) throw new Error('params — массив');
        if (arr.length) df.params = arr; else delete df.params;
      }), 'params') : null,
      d.paramsKey ? h('div', { class: 'hint' }, 'params: [{ key, label, default, drives: [{ shape: имя фигуры, field: x|y|w|h|d, k? }] }] — числа, которые задаются у каждого экземпляра в приложении; геометрия в файле — при значениях default.') : null,
    );
  }

  // ---------- Layers ----------
  function renderLayers(){
    const d = Doc.def();
    const used = new Set();
    if (d) for (const v of Object.values(d.variants)) for (const s of v.shapes) for (const l of Shapes.layersOf(s)) used.add(l);
    const here = new Set();
    for (const s of Doc.shapes()) for (const l of Shapes.layersOf(s)) here.add(l);
    fill('layerPanel', used.size ? [...used].map(l => {
      const def = Layers.get(l);
      const m = def && def.machining;
      const info = !def ? 'неизвестный слой' : m ? `${m.side === 'top' ? 'сверху' : 'снизу'}, ${m.millType}, глубина ${m.depth}` : 'не фрезеруется';
      return h('label', { class: 'layer' + (here.has(l) ? '' : ' unused') },
        h('input', { type: 'checkbox', checked: !Canvas.isLayerHidden(l), onchange: (e) => Canvas.setLayerHidden(l, !e.target.checked) }),
        h('i', { class: 'dot', style: `background:${(def && def.style && def.style.stroke) || '#ff3b6b'}` }),
        h('span', {}, l), h('small', {}, info));
    }) : h('div', { class: 'empty' }, 'Слоёв пока нет'));
  }

  function render(reason){
    renderList();
    renderProps();
    renderOps();
    if (reason !== 'live' && reason !== 'select') { renderVariant(); renderElement(); renderLayers(); }
  }

  function init(statusFn){ status = statusFn; }

  return { init, render, h, fmt, evalNum, layerOptions, run, renderLayers };
})();
