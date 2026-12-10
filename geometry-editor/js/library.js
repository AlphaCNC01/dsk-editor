// ============================================================================
// Library — where element definitions come from and go to.
//   - On start: the definitions the page itself loaded (the elements:begin
//     <script> block, the same files the app loads).
//   - With the project folder connected: re-read from disk (fresh even
//     if the browser cached the scripts), saved back with ElementFile.write,
//     and a new data file is registered in index.html,
//     geometry-editor/index.html and sw.js (ElementFile.syncList).
//   - Without the File System Access API: download the file instead.
// ============================================================================
const Library = (() => {
  const ID = /^[a-z][A-Za-z0-9]*$/;

  function fromPage(){
    for (const d of Elements.allDefs()) Doc.addEntry(d, d.file);
  }

  // Files listed between the elements:begin/end markers of index.html.
  function listed(indexHtml){
    const lines = indexHtml.split(/\r?\n/);
    const b = lines.findIndex(l => l.includes('elements:begin')), e = lines.findIndex(l => l.includes('elements:end'));
    return lines.slice(b + 1, e).map(l => (/src="([^"]+)"/.exec(l) || [])[1]).filter(Boolean);
  }

  // Re-reads every element file from the project folder. Unsaved edits
  // are kept. Returns a list of problems (file: message).
  async function fromDisk(){
    const problems = [];
    const order = listed(await ProjectFS.read('index.html'));
    const onDisk = (await ProjectFS.list('js/elements')).filter(n => n.endsWith('.js')).map(n => 'js/elements/' + n);
    const files = [...order.filter(f => onDisk.includes(f)), ...onDisk.filter(f => !order.includes(f))];
    for (const file of files) {
      try {
        const text = await ProjectFS.read(file);
        const def = ElementFile.read(text);
        const e = Doc.entry(def.id);
        if (e && Doc.isDirty(e)) {
          if (JSON.stringify(def) === e.savedJson) e.diskText = text;
          continue;
        }
        Doc.addEntry(def, file, { diskText: text });
      } catch (err) {
        problems.push(`${file}: ${err.message}`);
      }
    }
    Doc.emit('list');
    return problems;
  }

  // ---------- Validation ----------
  const finite = (...n) => n.every(Number.isFinite);
  function checkShape(s){
    switch (s.type) {
      case 'rect': if (!finite(s.x, s.y, s.w, s.h) || s.w <= 0 || s.h <= 0) return 'прямоугольник: нужны x, y и w, h > 0'; break;
      case 'circle': if (!finite(s.x, s.y, s.d) || s.d <= 0) return 'окружность: нужны x, y и d > 0'; break;
      case 'slot': if (!finite(s.x, s.y, s.w, s.d) || s.d <= 0 || s.w < s.d) return 'паз: нужны x, y, d > 0 и w ≥ d'; break;
      case 'hole': if (!finite(s.x, s.y)) return 'отверстие: нужны x, y';
        if (!Holes.KINDS[s.kind]) return `отверстие: неизвестный вид «${s.kind}» (есть ${Object.keys(Holes.KINDS).join(', ')})`;
        return null;
      case 'path': if (!Array.isArray(s.verts) || s.verts.length < 2) return 'контур: нужно хотя бы 2 вершины';
        if (!s.verts.every(v => finite(v.x, v.y, v.bulge || 0))) return 'контур: вершина с нечисловыми координатами'; break;
      default: return `неизвестный тип фигуры «${s.type}»`;
    }
    if (!Layers.get(s.layer)) return `неизвестный слой «${s.layer}» (слои — js/core/layers.js)`;
    return null;
  }

  // -> [messages]; empty = can be saved.
  function check(def){
    const out = [];
    if (!def.id || !ID.test(def.id)) out.push('id: латиница в camelCase, например usbHub');
    if (def.paramsKey && !ID.test(def.paramsKey)) out.push('paramsKey: латиница в camelCase');
    const keys = Object.keys(def.variants || {});
    if (!keys.length) out.push('нет ни одного варианта');
    if (def.defaultVariant && !keys.includes(def.defaultVariant)) out.push(`defaultVariant «${def.defaultVariant}» — нет такого варианта`);
    for (const k of keys) {
      const v = def.variants[k];
      if (!Array.isArray(v.shapes)) { out.push(`${k}: нет shapes`); continue; }
      v.shapes.forEach((s, i) => { const m = checkShape(s); if (m) out.push(`${k}, фигура ${i + 1}: ${m}`); });
    }
    out.push(...Shapes.checkParams(def.params, def.variants));
    return out;
  }

  // ---------- Save ----------
  function textOf(entry){
    const text = ElementFile.write(entry.def);
    const eol = entry.diskText && entry.diskText.includes('\r\n') ? '\r\n' : '\n';
    return text.replace(/\n/g, eol);
  }

  function download(entry){
    const blob = new Blob([textOf(entry)], { type: 'text/javascript' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = entry.file.split('/').pop();
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  // Returns a status message. Throws on validation errors / refusal.
  async function save(entry){
    const problems = check(entry.def);
    if (problems.length) throw new Error('Не сохранено: ' + problems.join('; '));
    if (!ProjectFS.connected) {
      if (!ProjectFS.supported) { download(entry); return `Файл ${entry.file} скачан — положите его в папку проекта`; }
      await ProjectFS.connect();
    }
    const text = textOf(entry);
    if (await ProjectFS.exists(entry.file)) {
      const disk = await ProjectFS.read(entry.file);
      const changedOutside = entry.isNew || entry.diskText == null || disk !== entry.diskText;
      if (changedOutside && disk !== text &&
          !confirm(`Файл ${entry.file} на диске отличается от того, что редактор открыл${entry.isNew ? ' (такой файл уже есть)' : ''}. Перезаписать?`)) {
        throw new Error('Сохранение отменено');
      }
    }
    await ProjectFS.write(entry.file, text);
    Doc.markSaved(entry, text);
    const reg = await register();
    return `Сохранено: ${entry.file}` + (reg.length ? `; список файлов обновлён в ${reg.join(', ')}` : '');
  }

  // Brings the three lists of data files in line with js/elements/.
  // Returns the files it changed.
  async function register(){
    const files = (await ProjectFS.list('js/elements')).filter(n => n.endsWith('.js')).map(n => 'js/elements/' + n);
    const changed = [];
    for (const r of ElementFile.REGISTRATIONS) {
      const text = await ProjectFS.read(r.path);
      const next = ElementFile.syncList(text, files, r);
      if (next !== text) { await ProjectFS.write(r.path, next); changed.push(r.path); }
    }
    return changed;
  }

  // ---------- New element ----------
  const fileFor = (id) => 'js/elements/' + id.replace(/[A-Z]/g, m => '-' + m.toLowerCase()) + '.js';

  function create({ id, paramsKey, variantKey = 'standard', sku = '', label = '' }){
    if (!ID.test(id || '')) throw new Error('id: латиница в camelCase, например usbHub');
    if (Doc.entry(id)) throw new Error(`Элемент «${id}» уже есть`);
    if (paramsKey) {
      if (!ID.test(paramsKey)) throw new Error('paramsKey: латиница в camelCase');
      if (Doc.list().some(e => e.def.paramsKey === paramsKey)) throw new Error(`paramsKey «${paramsKey}» уже занят`);
    }
    const file = fileFor(id);
    if (Doc.list().some(e => e.file === file)) throw new Error(`Файл ${file} уже занят`);
    const def = { id };
    if (paramsKey) def.paramsKey = paramsKey;
    def.defaultVariant = variantKey;
    def.notes = '';
    if (paramsKey) def.ui = { label: label || id, addLabel: 'Добавить', defaults: { anchor: 'topLeft', insetX: 100, insetY: 100 } };
    def.variants = { [variantKey]: { sku, label, supplierSku: '', supplierMark: '', shapes: [] } };
    Doc.addEntry(def, file, { isNew: true });
    Doc.emit('list');
    return def;
  }

  return { fromPage, fromDisk, check, save, download, register, create, textOf, fileFor };
})();
