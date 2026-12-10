// ============================================================================
// ProjectFS — read and write files of the project folder through the File
// System Access API (Chrome/Edge, both from file:// and https). The folder
// is picked once; its handle is kept in IndexedDB, so after a reload one
// click ("Подключить") restores write access (the browser asks again).
// Without the API (Firefox, Safari) the editor falls back to downloading
// the file instead (see main.js).
// ============================================================================
const ProjectFS = (() => {
  const supported = typeof window.showDirectoryPicker === 'function';
  const DB = 'dsk-geometry-editor', STORE = 'handles', KEY = 'project';
  let root = null;      // FileSystemDirectoryHandle with permission
  let stored = null;    // handle from IndexedDB still waiting for permission

  function idb(mode, fn){
    return new Promise((resolve, reject) => {
      const open = indexedDB.open(DB, 1);
      open.onupgradeneeded = () => open.result.createObjectStore(STORE);
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const tx = open.result.transaction(STORE, mode);
        const req = fn(tx.objectStore(STORE));
        tx.oncomplete = () => resolve(req && req.result);
        tx.onerror = () => reject(tx.error);
      };
    });
  }

  // Called on startup: reconnects silently if the browser still grants
  // access, otherwise remembers the handle for connect().
  async function restore(){
    if (!supported) return false;
    try {
      const h = await idb('readonly', s => s.get(KEY));
      if (!h) return false;
      if (await h.queryPermission({ mode: 'readwrite' }) === 'granted') { root = h; return true; }
      stored = h;
    } catch (e) { /* no stored handle */ }
    return false;
  }

  // Needs a user gesture (button click).
  async function connect({ pickNew = false } = {}){
    if (!supported) throw new Error('Браузер не умеет писать в папки (нужен Chrome или Edge)');
    let h = null;
    if (stored && !pickNew) {
      if (await stored.requestPermission({ mode: 'readwrite' }) === 'granted') h = stored;
    }
    if (!h) h = await window.showDirectoryPicker({ id: 'dsk-editor', mode: 'readwrite' });
    if (!(await isProject(h))) throw new Error(`«${h.name}» — не папка проекта: в ней должны быть index.html и js/elements/`);
    root = h; stored = null;
    await idb('readwrite', s => s.put(h, KEY));
    return h.name;
  }

  async function isProject(h){
    try {
      await h.getFileHandle('index.html');
      await (await h.getDirectoryHandle('js')).getDirectoryHandle('elements');
      return true;
    } catch (e) { return false; }
  }

  async function dirOf(path, create){
    const parts = path.split('/');
    const name = parts.pop();
    let d = root;
    for (const p of parts) d = await d.getDirectoryHandle(p, { create });
    return { d, name };
  }

  async function read(path){
    const { d, name } = await dirOf(path, false);
    return (await (await d.getFileHandle(name)).getFile()).text();
  }
  async function exists(path){ try { await read(path); return true; } catch (e) { return false; } }

  async function write(path, text){
    const { d, name } = await dirOf(path, true);
    const w = await (await d.getFileHandle(name, { create: true })).createWritable();
    await w.write(text);
    await w.close();
  }

  // Names of the files in a folder (not recursive).
  async function list(dir){
    let d = root;
    for (const p of dir.split('/')) d = await d.getDirectoryHandle(p);
    const out = [];
    for await (const [name, h] of d.entries()) if (h.kind === 'file') out.push(name);
    return out.sort();
  }

  return {
    supported, restore, connect, read, write, exists, list,
    get connected(){ return !!root; }, get pending(){ return !!stored; }, get name(){ return root && root.name; },
  };
})();
