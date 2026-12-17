// ============================================================================
// UI app: projects folder — reads and writes order projects straight in the
// folder of order folders on disk (…/дубовые столешницы JDK), replacing the
// old localStorage "recent projects" history.
//
// Layout on disk: <root>/<order>/<order>.json, e.g. DSK1160/DSK1160.json —
// the same file the "Сохранить" button used to download. Other files in an
// order folder (.tap, .art, .cdr, макет .png…) are never touched.
//
// Access goes through the File System Access API (Chrome/Edge, works from
// file:// and http(s)) — same approach as geometry-editor/js/project-fs.js.
// The folder is picked once; its handle lives in IndexedDB, and after a
// browser restart one click re-grants access. Without the API (Firefox,
// Safari) "Сохранить" falls back to a plain download.
//
// Many tables are hand-edited, so files on disk are never overwritten
// silently: saving asks first when the target file exists but isn't the
// one opened in this tab, or when it changed on disk after it was opened
// (another machine via Syncthing, another tab).
//
// The "link" (which folder file this tab is editing, its mtime when
// opened/saved, and the project state at that moment) travels in the
// sessionStorage draft (app-state.js), so a reload keeps it.
// ============================================================================

(function(){
  const el = UI.el;

  const supported = typeof window.showDirectoryPicker === 'function';
  const IDB_NAME = 'dsk-editor', IDB_STORE = 'handles', IDB_KEY = 'projectsRoot';
  const OLD_HISTORY_KEY = 'dskEditor.history.v1';
  const DIRTY_DEBOUNCE_MS = 300;

  let root = null;     // FileSystemDirectoryHandle with readwrite permission
  let stored = null;   // handle from IndexedDB still waiting for permission
  let link = null;     // { order, mtime, snapshot } — see header
  let projects = null; // cached folder listing [{ order, mtime }]
  let filter = '';

  // ---------- IndexedDB: remember the folder handle ----------
  function idb(mode, fn){
    return new Promise((resolve, reject) => {
      const open = indexedDB.open(IDB_NAME, 1);
      open.onupgradeneeded = () => open.result.createObjectStore(IDB_STORE);
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const tx = open.result.transaction(IDB_STORE, mode);
        const req = fn(tx.objectStore(IDB_STORE));
        tx.oncomplete = () => { open.result.close(); resolve(req && req.result); };
        tx.onerror = () => reject(tx.error);
      };
    });
  }

  async function restoreFolder(){
    if (!supported) return;
    try {
      const h = await idb('readonly', s => s.get(IDB_KEY));
      if (!h) return;
      if (await h.queryPermission({ mode: 'readwrite' }) === 'granted') root = h;
      else stored = h;
    } catch (err) { /* nothing stored / IndexedDB unavailable */ }
  }

  // Needs a user gesture. Returns false if the user cancelled the picker.
  async function connectFolder({ pickNew = false } = {}){
    if (!supported) throw new Error('Браузер не умеет работать с папками — нужен Chrome или Edge.');
    let h = null;
    if (stored && !pickNew) {
      if (await stored.requestPermission({ mode: 'readwrite' }) === 'granted') h = stored;
    }
    if (!h) {
      try {
        h = await window.showDirectoryPicker({ id: 'dsk-projects', mode: 'readwrite' });
      } catch (err) {
        if (err && err.name === 'AbortError') return false;
        throw err;
      }
    }
    root = h; stored = null; projects = null;
    try { await idb('readwrite', s => s.put(h, IDB_KEY)); } catch (err) { /* works for this session anyway */ }
    return true;
  }

  // ---------- file access ----------
  function orderKey(raw){
    const order = UI.sanitizeFilename(raw);
    // The form starts as a bare "DSK" prefix — not an order number yet.
    if (!(raw || '').trim() || /^dsk$/i.test(order)) return null;
    return order;
  }

  // One table of an order with several ("DSK1109-2") lives in the order's
  // own folder: DSK1109/DSK1109-2.json. A folder named exactly like the
  // number wins, if there is one.
  async function projectDirHandle(order, create){
    const m = order.match(/^(DSK\d+)-\d+$/i);
    if (!m) return root.getDirectoryHandle(order, { create });
    try {
      return await root.getDirectoryHandle(order);
    } catch (err) {
      if (!err || err.name !== 'NotFoundError') throw err;
      return root.getDirectoryHandle(m[1], { create });
    }
  }

  async function projectFileHandle(order, create){
    const dir = await projectDirHandle(order, create);
    return dir.getFileHandle(order + '.json', { create });
  }

  async function statProject(order){
    try {
      const file = await (await projectFileHandle(order, false)).getFile();
      return file;
    } catch (err) {
      if (err && err.name === 'NotFoundError') return null;
      throw err;
    }
  }

  async function listProjects(){
    const out = [];
    for await (const [name, h] of root.entries()) {
      if (h.kind !== 'directory') continue;
      // <order>.json and, for several tables, <order>-1.json, <order>-2.json;
      // a folder may have none (old ArtCAM-only orders etc)
      try {
        for await (const [fileName, fh] of h.entries()) {
          if (fh.kind !== 'file' || !fileName.startsWith(name) || !/^(-\d+)?\.json$/i.test(fileName.slice(name.length))) continue;
          const file = await fh.getFile();
          out.push({ order: fileName.slice(0, -5), mtime: file.lastModified });
        }
      } catch (err) { /* unreadable folder: skip it */ }
    }
    out.sort((a, b) => b.mtime - a.mtime);
    return out;
  }

  // ---------- link / dirty state ----------
  // link.snapshot is the project state at the last open/save; for a tab
  // not tied to a folder file (blank start, hand-loaded file, share link)
  // link is { order: null, snapshot } so "unsaved changes" still works.
  function currentSnapshot(){ return JSON.stringify(UI.buildProjectData()); }

  // next: { order, mtime, snapshot? } for a folder file, or null for
  // "not in the folder"; dirty: true marks the state as unsaved from the
  // start (e.g. opened from the old browser history). sourceText: the text
  // of a file loaded by hand ("Загрузить" / drag and drop) — only its hash
  // is kept, so saving can tell the folder's own file picked by hand from
  // a different project with the same number.
  function setProjectLink(next, { dirty = false, sourceText = null } = {}){
    const snapshot = dirty ? null : (next && next.snapshot) || currentSnapshot();
    link = next && next.order ? { order: next.order, mtime: next.mtime, snapshot } : { order: null, mtime: 0, snapshot };
    const source = sourceText != null ? hashText(sourceText) : next && next.source;
    if (source) link.source = source;
    updateIndicator();
    if (UI.saveDraftLocally) UI.saveDraftLocally();
  }

  // FNV-1a over UTF-16 code units, plus the length — enough to recognise
  // the same file, not a security check.
  function hashText(text){
    let h = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(16) + ':' + text.length;
  }

  function isDirty(){
    return !link || link.snapshot !== currentSnapshot();
  }

  function updateIndicator(){
    const label = el('saveProjectBtn').querySelector('span');
    const dirty = isDirty();
    label.textContent = dirty ? 'Сохранить*' : (link && link.order ? 'Сохранено' : 'Сохранить');
    el('saveProjectBtn').title = root
      ? 'Сохранить в папку проектов: ' + (orderKey(el('orderNumber').value) || '<номер заказа>') + '.json (Ctrl+S)'
      : 'Сохранить проект в JSON (Ctrl+S)';
  }

  let dirtyTimer = null;
  function scheduleIndicator(){
    clearTimeout(dirtyTimer);
    dirtyTimer = setTimeout(updateIndicator, DIRTY_DEBOUNCE_MS);
  }

  // ---------- open / save ----------
  async function openProject(order){
    if (isDirty()) {
      const what = link && link.order ? `В ${link.order} есть несохранённые изменения.` : 'Текущий макет не сохранён.';
      const again = link && link.order === order ? ` Заново открыть ${order} с диска?` : ` Открыть ${order} без сохранения?`;
      if (!confirm(what + again)) return;
    }
    try {
      const file = await (await projectFileHandle(order, false)).getFile();
      const { data, warnings } = ConfiguratorImport.parseText(await file.text());
      UI.applyProjectData(data);
      setProjectLink({ order, mtime: file.lastModified });
      closeMenu();
      if (warnings.length) alert('Проект загружен, но:\n• ' + warnings.join('\n• '));
    } catch (err) {
      alert(`Не удалось открыть ${order}: ` + err.message);
    }
  }

  async function saveProject(){
    if (!root) {
      if (!supported) { UI.downloadProject(); return; }
      try {
        if (!(await connectFolder())) return;
      } catch (err) { alert('Не удалось подключить папку: ' + err.message); return; }
    }
    const order = orderKey(el('orderNumber').value);
    if (!order) { alert('Укажите номер заказа — по нему называется папка и файл проекта.'); return; }
    try {
      const existing = await statProject(order);
      if (existing) {
        const fmt = formatTimestamp(existing.lastModified);
        if (!link || link.order !== order) {
          // The same file picked by hand with "Загрузить": nothing on disk
          // that this tab hasn't seen, so no question.
          const sameFile = link && link.source && link.source === hashText(await existing.text());
          if (!sameFile && !confirm(`В папке уже есть проект ${order} (изменён ${fmt}), и открыт был не он.\nПерезаписать его текущим макетом?`)) return;
        } else if (existing.lastModified > link.mtime + 1000) {
          if (!confirm(`Файл ${order}.json изменили на диске после открытия (${fmt}).\nПерезаписать его текущим макетом?`)) return;
        }
      }
      const data = UI.buildProjectData();
      const w = await (await projectFileHandle(order, true)).createWritable();
      await w.write(UI.projectJson(data));
      await w.close();
      const saved = await statProject(order);
      setProjectLink({ order, mtime: saved ? saved.lastModified : Date.now(), snapshot: JSON.stringify(data) });
      projects = null;
    } catch (err) {
      alert(`Не удалось сохранить ${order}: ` + err.message);
    }
  }

  // ---------- dropdown ----------
  function formatTimestamp(ms){
    const d = new Date(ms);
    const pad = n => String(n).padStart(2, '0');
    return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${String(d.getFullYear()).slice(2)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function escapeHtml(str){
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
  }

  function loadOldHistory(){
    try {
      const list = JSON.parse(localStorage.getItem(OLD_HISTORY_KEY) || '[]');
      return Array.isArray(list) ? list : [];
    } catch (err) { return []; }
  }

  function renderMenu(){
    const header = el('historyMenu').querySelector('.history-header');
    const body = el('historyList');
    const empty = el('historyMenu').querySelector('.history-empty');
    empty.style.display = 'none';
    body.innerHTML = '';

    if (!root) {
      header.textContent = 'Папка проектов';
      const box = document.createElement('div');
      box.className = 'folder-connect';
      if (!supported) {
        box.innerHTML = '<p>Этот браузер не умеет работать с папками. Откройте редактор в Chrome или Edge — или сохраняйте и загружайте JSON вручную.</p>';
      } else {
        box.innerHTML = stored
          ? `<p>Нужно заново разрешить доступ к папке «${escapeHtml(stored.name)}».</p><button type="button" class="btn-icon" data-act="connect">Разрешить доступ</button><button type="button" class="folder-link" data-act="pick">Выбрать другую папку</button>`
          : '<p>Выберите папку с проектами заказов (DSK…/DSK….json).</p><button type="button" class="btn-icon" data-act="pick">Выбрать папку</button>';
      }
      body.appendChild(box);
      renderOldHistory(body);
      return;
    }

    header.innerHTML = `<span>${escapeHtml(root.name)}</span><button type="button" class="folder-link" data-act="pick" title="Выбрать другую папку">сменить</button>`;
    const search = document.createElement('input');
    search.type = 'search';
    search.className = 'folder-search';
    search.placeholder = 'Поиск по номеру';
    search.value = filter;
    search.addEventListener('input', () => { filter = search.value; renderRows(); });
    body.appendChild(search);
    const rows = document.createElement('div');
    rows.className = 'folder-rows';
    body.appendChild(rows);
    renderOldHistory(body);

    function renderRows(){
      rows.innerHTML = '';
      if (!projects) { rows.innerHTML = '<div class="history-empty" style="display:block">Читаю папку…</div>'; return; }
      const q = filter.trim().toLowerCase();
      const shown = q ? projects.filter(p => p.order.toLowerCase().includes(q)) : projects;
      if (!shown.length) {
        rows.innerHTML = `<div class="history-empty" style="display:block">${projects.length ? 'Ничего не найдено' : 'В папке нет проектов вида DSK…/DSK….json'}</div>`;
        return;
      }
      for (const p of shown) {
        const row = document.createElement('div');
        row.className = 'history-item' + (link && link.order === p.order ? ' current' : '');
        row.innerHTML = `
          <div class="history-item-info">
            <div class="history-item-order">${escapeHtml(p.order)}</div>
            <div class="history-item-date">${formatTimestamp(p.mtime)}</div>
          </div>`;
        row.addEventListener('click', () => openProject(p.order));
        rows.appendChild(row);
      }
    }

    renderRows();
    if (!projects) {
      listProjects()
        .then(list => { projects = list; renderRows(); })
        .catch(err => { rows.innerHTML = `<div class="history-empty" style="display:block">Не удалось прочитать папку: ${escapeHtml(err.message)}</div>`; });
    }
    setTimeout(() => search.focus(), 0);
  }

  // Read-only leftovers of the old localStorage history, so nothing that
  // was only kept there gets lost: open one and save it into the folder.
  function renderOldHistory(body){
    const old = loadOldHistory();
    if (!old.length) return;
    const det = document.createElement('details');
    det.className = 'old-history';
    det.innerHTML = `<summary>Старая история браузера (${old.length})</summary>`;
    for (const entry of old) {
      const row = document.createElement('div');
      row.className = 'history-item';
      row.innerHTML = `
        <div class="history-item-info">
          <div class="history-item-order">${escapeHtml(entry.orderNumber || '(без номера)')}</div>
          <div class="history-item-date">${formatTimestamp(entry.updatedAt)}</div>
        </div>`;
      row.addEventListener('click', () => {
        if (isDirty() && !confirm('Текущий макет не сохранён. Открыть запись из старой истории?')) return;
        try {
          UI.applyProjectData(entry.data);
          setProjectLink(null, { dirty: true });
          closeMenu();
        } catch (err) { alert('Не удалось открыть запись: ' + err.message); }
      });
      det.appendChild(row);
    }
    body.appendChild(det);
  }

  el('historyMenu').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    e.stopPropagation();
    try {
      const prevName = root && root.name;
      if (await connectFolder({ pickNew: btn.dataset.act === 'pick' })) {
        // A link into a different folder no longer means anything; keep
        // the unsaved-changes state as it was.
        if (link && link.order && prevName && prevName !== root.name) {
          const dirty = isDirty();
          setProjectLink(null, { dirty });
        }
        renderMenu();
      }
    } catch (err) {
      alert('Не удалось подключить папку: ' + err.message);
    }
  });

  function openMenu(){
    renderMenu();
    el('historyMenu').classList.add('open');
    el('historyMenuToggle').setAttribute('aria-expanded', 'true');
  }
  function closeMenu(){
    el('historyMenu').classList.remove('open');
    el('historyMenuToggle').setAttribute('aria-expanded', 'false');
  }

  el('historyMenuToggle').addEventListener('click', (e) => {
    e.stopPropagation();
    if (el('historyMenu').classList.contains('open')) closeMenu();
    else openMenu();
  });
  document.addEventListener('click', (e) => {
    if (!el('orderSplit').contains(e.target)) closeMenu();
  });

  el('saveProjectBtn').addEventListener('click', saveProject);
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.code === 'KeyS') {
      e.preventDefault();
      saveProject();
    }
  });

  // Same change triggers as the sessionStorage autosave in app-state.js.
  Object.values(UI.inputs).forEach(inp => {
    inp.addEventListener('input', scheduleIndicator);
    inp.addEventListener('change', scheduleIndicator);
  });
  el('controls').addEventListener('input', scheduleIndicator);
  el('controls').addEventListener('change', scheduleIndicator);
  el('controls').addEventListener('click', scheduleIndicator);

  restoreFolder().then(updateIndicator);

  UI.setProjectLink = setProjectLink;
  UI.updateSaveIndicator = scheduleIndicator; // after a change not made in the form (undo)
  UI.getProjectLink = () => link && { ...link };
})();
