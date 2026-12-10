// ============================================================================
// Main — wires the editor together: top bar (element / variant / folder /
// save), tool bar and tool options, keyboard shortcuts, status bar, the
// code tab and the dialogs. See js/doc.js for the model.
// ============================================================================
(() => {
  const $ = (id) => document.getElementById(id);
  const { h } = Panels;
  let codeMirror = null, codeTimer = null, tab = 'canvas';

  // ---------- Status bar ----------
  let msgTimer = null;
  function status(text, isError){
    const m = $('statusMsg');
    m.textContent = text || '';
    m.className = isError ? 'err' : '';
    clearTimeout(msgTimer);
    if (text && !isError) msgTimer = setTimeout(() => { m.textContent = ''; }, 6000);
  }
  async function runAsync(fn){
    try { const msg = await fn(); if (typeof msg === 'string') status(msg); }
    catch (e) { if (e.name !== 'AbortError') status(e.message, true); }
  }

  // ---------- Top bar ----------
  function fillSelects(){
    const cur = Doc.current();
    $('elemSelect').replaceChildren(...Doc.list().map(e => h('option', { value: e.id, selected: cur && e.id === cur.id ? true : null },
      `${e.id}${Doc.isDirty(e) ? ' ●' : ''}`)));
    const d = Doc.def();
    $('variantSelect').replaceChildren(...(d ? Object.entries(d.variants) : []).map(([k, v]) => h('option', {
      value: k, selected: k === Doc.variantName() ? true : null,
    }, `${v.sku || k}${v.label ? ' — ' + v.label : ''}${k === d.defaultVariant ? ' ★' : ''}`)));
    $('saveBtn').classList.toggle('dirty', Doc.isDirty());
    document.title = `${cur ? cur.id + (Doc.isDirty() ? ' ●' : '') + ' — ' : ''}DSK — Редактор элементов`;
  }

  function folderButton(){
    const b = $('folderBtn');
    if (!ProjectFS.supported) { b.textContent = 'Папка недоступна — файлы скачиваются'; b.disabled = true; return; }
    b.textContent = ProjectFS.connected ? `Папка: ${ProjectFS.name} ⟳` : ProjectFS.pending ? 'Подключить папку проекта' : 'Выбрать папку проекта';
    b.title = ProjectFS.connected ? 'Перечитать элементы с диска (несохранённые правки остаются)' : 'Папка репозитория dsk-editor: туда сохраняются файлы элементов';
    b.classList.toggle('warn', !ProjectFS.connected);
  }

  async function reloadFromDisk(){
    const problems = await Library.fromDisk();
    const cur = Doc.current();
    if (cur) Doc.open(cur.id, Doc.variantName()); else openFirst();
    return problems.length ? 'Не прочитаны: ' + problems.join('; ') : `Элементы прочитаны из папки ${ProjectFS.name}`;
  }

  function openFirst(){
    const [id, vk] = decodeURIComponent(location.hash.slice(1)).split('/');
    const last = localStorage.getItem('geomEditor.last');
    const pick = (Doc.entry(id) && id) || (last && Doc.entry(last) && last) || (Doc.list()[0] || {}).id;
    if (pick) Doc.open(pick, vk);
  }

  function askKey(text, def){
    const k = prompt(text, def);
    if (k == null) return null;
    const key = k.trim();
    if (!key) return null;
    if (Doc.def().variants[key]) throw new Error(`Вариант «${key}» уже есть`);
    return key;
  }

  // ---------- Code tab ----------
  function showTab(name){
    tab = name;
    document.querySelectorAll('#tabs .tab').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
    $('codePane').hidden = name !== 'code';
    SheetView.show(name === 'sheet');
    $('canvas').style.visibility = name === 'canvas' ? '' : 'hidden';
    $('zoomBox').hidden = name !== 'canvas';
    if (name === 'code') {
      if (!codeMirror) {
        codeMirror = CodeMirror.fromTextArea($('codeArea'), {
          mode: 'javascript', theme: 'dracula', lineNumbers: true, matchBrackets: true, indentUnit: 2, tabSize: 2,
        });
        codeMirror.on('change', (cm, ch) => { if (ch.origin !== 'setValue') { clearTimeout(codeTimer); codeTimer = setTimeout(codeToDoc, 400); } });
      }
      docToCode();
      codeMirror.refresh();
      codeMirror.focus();
    }
  }
  function docToCode(){
    if (!codeMirror || tab !== 'code' || !Doc.current()) return;
    const text = ElementFile.write(Doc.def());
    if (codeMirror.getValue() !== text) {
      const sc = codeMirror.getScrollInfo(), cur = codeMirror.getCursor();
      codeMirror.setValue(text);
      codeMirror.scrollTo(sc.left, sc.top);
      codeMirror.setCursor(cur);
    }
    $('codeError').textContent = '';
  }
  function codeToDoc(){
    try {
      const def = ElementFile.read(codeMirror.getValue());
      if (def.id !== Doc.def().id) throw new Error(`id менять нельзя (было «${Doc.def().id}»)`);
      for (const [k, v] of Object.entries(def.variants)) for (const s of v.shapes || []) Shapes.shapeToParts(s);
      Doc.replaceDef(def, { source: 'code' });
      $('codeError').textContent = '';
    } catch (e) {
      $('codeError').textContent = e.message;
    }
  }

  // ---------- Tool options ----------
  function toolOptions(){
    const t = Tools.current();
    $('toolName').textContent = Tools.NAMES[t];
    $('optLayer').hidden = !['rect', 'circle', 'slot', 'path'].includes(t);
    $('optHole').hidden = t !== 'hole';
    $('optSlot').hidden = t !== 'slot';
    document.querySelectorAll('#toolBar .tool').forEach(b => b.classList.toggle('active', b.dataset.tool === t));
  }

  // ---------- Keyboard ----------
  const TOOL_KEYS = { KeyV: 'select', KeyR: 'rect', KeyC: 'circle', KeyS: 'slot', KeyH: 'hole', KeyP: 'path', KeyM: 'measure' };
  function onKey(ev){
    const ctrl = ev.ctrlKey || ev.metaKey;
    if (ctrl && ev.code === 'KeyS') { ev.preventDefault(); save(); return; }
    if (Viewport.isTyping(ev) || tab !== 'canvas') return;
    if (document.querySelector('dialog[open]')) return;
    const act = (fn) => { ev.preventDefault(); Panels.run(fn); };
    if (ctrl) {
      if (ev.code === 'KeyZ' && !ev.shiftKey) return act(() => Doc.undo());
      if (ev.code === 'KeyY' || (ev.code === 'KeyZ' && ev.shiftKey)) return act(() => Doc.redo());
      if (ev.code === 'KeyD') return act(() => Ops.duplicate());
      if (ev.code === 'KeyC') return act(() => `Скопировано фигур: ${Ops.copy()}`);
      if (ev.code === 'KeyX') return act(() => Ops.cut());
      if (ev.code === 'KeyV') return act(() => Ops.paste());
      if (ev.code === 'KeyA') return act(() => Ops.selectAll());
      return;
    }
    if (Tools.key(ev)) { ev.preventDefault(); return; }
    if (ev.key === 'Delete' || ev.key === 'Backspace') return act(() => Ops.remove());
    const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
    if (arrows[ev.key] && Doc.getSelection().length) {
      const st = Snap.settings.step * (ev.shiftKey ? 10 : 1);
      return act(() => Ops.moveBy(arrows[ev.key][0] * st, arrows[ev.key][1] * st));
    }
    if (ev.code === 'KeyF') return act(() => fit());
    if (TOOL_KEYS[ev.code] && !ev.altKey) return act(() => Tools.set(TOOL_KEYS[ev.code]));
  }

  function fit(){ Viewport.fit(ShapeOps.boundsOf(Doc.shapes())); }

  // ---------- Save / new ----------
  function save(){
    const e = Doc.current();
    if (!e) return;
    runAsync(async () => {
      const msg = await Library.save(e);
      folderButton();
      fillSelects();
      return msg;
    });
  }

  function newElementDialog(){
    const dlg = $('newElemDialog'), form = $('newElemForm');
    form.reset();
    $('newElemError').textContent = '';
    form.elements.id.oninput = () => {
      const id = form.elements.id.value.trim();
      form.elements.file.value = id ? Library.fileFor(id) : '';
      form.elements.paramsKey.placeholder = id ? id + 's' : 'usbHubs';
    };
    dlg.showModal();
    dlg.onclose = null;
    form.onsubmit = (ev) => {
      if (ev.submitter && ev.submitter.value === 'cancel') return;
      const f = form.elements;
      try {
        const def = Library.create({
          id: f.id.value.trim(), paramsKey: f.paramsKey.value.trim(), variantKey: f.variantKey.value.trim() || 'standard',
          sku: f.sku.value.trim(), label: f.label.value.trim(),
        });
        Doc.open(def.id);
        status(`Создан ${def.id}: нарисуйте геометрию и сохраните (файл ${Library.fileFor(def.id)} и регистрация появятся при сохранении)`);
      } catch (e) {
        ev.preventDefault();
        $('newElemError').textContent = e.message;
      }
    };
  }

  function importSvg(file){
    const reader = new FileReader();
    reader.onload = () => Panels.run(() => {
      if (!Doc.variant()) throw new Error('Сначала откройте элемент');
      const { shapes, warnings } = SvgImport.parse(reader.result, Tools.options.layer);
      let first;
      Doc.change(v => { first = v.shapes.length; v.shapes.push(...shapes); });
      Doc.select(shapes.map((_, k) => first + k));
      fit();
      return `Импортировано фигур: ${shapes.length} (слой ${Tools.options.layer}, центр габарита в 0,0)` +
        (warnings.length ? '. Внимание: ' + warnings.join('; ') : '');
    });
    reader.readAsText(file);
  }

  // ---------- Init ----------
  function init(){
    Viewport.init($('canvas'));
    Tools.init();
    Panels.init(status);
    SheetView.init();
    Library.fromPage();

    Doc.on((reason, source) => {
      if (reason === 'open') {
        fillSelects();
        Canvas.render();
        Panels.render('open');
        requestAnimationFrame(fit);
        docToCode();
        SheetView.render();
        const cur = Doc.current();
        if (cur) {
          localStorage.setItem('geomEditor.last', cur.id);
          history.replaceState(null, '', '#' + cur.id + '/' + Doc.variantName());
        }
        return;
      }
      if (reason === 'live') { Canvas.render(); Panels.render('live'); return; }
      if (reason === 'select') { Canvas.render(); Panels.render('select'); return; }
      if (reason === 'edit') {
        Canvas.render();
        Panels.render('edit');
        fillSelects();
        if (source !== 'code') docToCode();
        SheetView.render();
        return;
      }
      fillSelects();
    });
    Viewport.onChange(() => Canvas.overlay());

    Tools.onChange((what) => {
      if (what === 'tool') toolOptions();
      if (what === 'pointer') {
        const p = Tools.pointer;
        $('cursorPos').textContent = p ? `X ${Panels.fmt(ShapeOps.round(p.x))}   Y ${Panels.fmt(ShapeOps.round(p.y))}` : '';
      }
    });
    document.querySelectorAll('#toolBar .tool').forEach(b => b.addEventListener('click', () => Tools.set(b.dataset.tool)));

    // tool options
    const ls = $('layerSelect');
    ls.replaceChildren(...Panels.layerOptions().map(o => h('option', { value: o.value, selected: o.value === Tools.options.layer ? true : null }, o.label)));
    ls.onchange = () => { Tools.options.layer = ls.value; };
    const hk = $('holeKindSelect');
    hk.replaceChildren(...Object.entries(Holes.KINDS).map(([k, d]) => h('option', { value: k, selected: k === Tools.options.holeKind ? true : null }, `${k}: Ø${d.holeDia} / зенк. Ø${d.csDia}`)));
    hk.onchange = () => { Tools.options.holeKind = hk.value; };
    $('slotDInput').onchange = (e) => Panels.run(() => { Tools.options.slotD = Panels.evalNum(e.target.value); });
    $('gridStepInput').onchange = (e) => Panels.run(() => {
      const v = Panels.evalNum(e.target.value);
      if (!(v > 0)) throw new Error('Шаг сетки должен быть больше 0');
      Snap.settings.step = v;
    });
    $('snapGrid').onchange = (e) => { Snap.settings.grid = e.target.checked; };
    $('snapPoints').onchange = (e) => { Snap.settings.points = e.target.checked; };
    toolOptions();

    // top bar
    $('elemSelect').onchange = (e) => Doc.open(e.target.value);
    $('variantSelect').onchange = (e) => Doc.selectVariant(e.target.value);
    $('addVariantBtn').onclick = () => Panels.run(() => {
      const key = askKey('Ключ нового варианта (латиница, хранится в проектах)', 'new');
      if (key) Doc.addVariant(key, { sku: '', label: '', supplierSku: '', supplierMark: '', shapes: [] });
    });
    $('dupVariantBtn').onclick = () => Panels.run(() => {
      const key = askKey('Ключ копии варианта', Doc.variantName() + '2');
      if (key) Doc.addVariant(key, Doc.clone(Doc.variant()));
    });
    $('delVariantBtn').onclick = () => Panels.run(() => {
      const d = Doc.def();
      if (Object.keys(d.variants).length < 2) throw new Error('Это единственный вариант');
      if (confirm(`Удалить вариант «${Doc.variantName()}»? Проекты, где он стоит, перестанут его находить.`)) Doc.deleteVariant(Doc.variantName());
    });
    document.querySelectorAll('#tabs .tab').forEach(b => b.addEventListener('click', () => showTab(b.dataset.tab)));
    $('folderBtn').onclick = () => runAsync(async () => {
      if (!ProjectFS.connected) await ProjectFS.connect();
      folderButton();
      return reloadFromDisk();
    });
    $('newElemBtn').onclick = newElementDialog;
    $('importBtn').onclick = () => $('importFile').click();
    $('importFile').onchange = (e) => { if (e.target.files[0]) importSvg(e.target.files[0]); e.target.value = ''; };
    $('saveBtn').onclick = save;
    $('zoomIn').onclick = () => Viewport.zoomBy(1.4);
    $('zoomOut').onclick = () => Viewport.zoomBy(1 / 1.4);
    $('zoomFit').onclick = fit;

    window.addEventListener('keydown', onKey);
    window.addEventListener('beforeunload', (ev) => {
      if (Doc.list().some(e => Doc.isDirty(e))) { ev.preventDefault(); ev.returnValue = ''; }
    });

    folderButton();
    openFirst();
    ProjectFS.restore().then(ok => {
      folderButton();
      if (ok) runAsync(reloadFromDisk);
    });
  }

  init();
})();
