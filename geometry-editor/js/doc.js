// ============================================================================
// Doc — what the editor is editing: every element definition it knows
// about (one entry per js/elements/*.js data file), which one and which
// variant is open, the selection, and per-element undo/redo.
//
// An entry holds a plain-data copy of the definition (exactly what
// ElementFile.write turns into the file), never the live registry object
// the page's own <script> tags created, so editing here can't affect the
// loaded app code.
//
// Every edit goes through Doc.change(fn): it snapshots the element
// (JSON), runs fn, and notifies listeners. A drag records one undo step
// for the whole gesture: Doc.begin() before, Doc.live(fn) while moving,
// Doc.end() on release.
// ============================================================================
const Doc = (() => {
  const entries = new Map();   // id -> entry
  let cur = null;              // open entry
  let variantKey = null;
  let selection = [];          // indices into the open variant's shapes
  let vertex = null;           // selected vertex of a single selected path
  const listeners = [];
  const UNDO_LIMIT = 200;

  const clone = (o) => JSON.parse(JSON.stringify(o));

  // reason: 'open' (another element/variant), 'edit', 'live' (mid-drag),
  // 'select', 'saved', 'list' (entries added/renamed)
  function emit(reason, source){ for (const f of listeners) f(reason, source); }
  function on(f){ listeners.push(f); }

  // ---------- Entries ----------
  // def: definition data; file: 'js/elements/x.js'; diskText: the file's
  // text as last read from / written to disk (null if unknown or new).
  function addEntry(def, file, { diskText = null, isNew = false } = {}){
    const old = entries.get(def.id);
    const entry = {
      id: def.id, file, def: clone(def), diskText, isNew,
      savedJson: isNew ? null : JSON.stringify(def),
      undo: old ? old.undo : [], redo: old ? old.redo : [],
    };
    entries.set(def.id, entry);
    if (cur && cur.id === def.id) {
      cur = entry;
      if (!entry.def.variants[variantKey]) variantKey = firstVariant(entry);
      clampSelection();
    }
    return entry;
  }
  const list = () => [...entries.values()];
  const entry = (id) => entries.get(id);
  const isDirty = (e = cur) => !!e && (e.isNew || JSON.stringify(e.def) !== e.savedJson);

  function markSaved(e, diskText){
    e.savedJson = JSON.stringify(e.def);
    e.diskText = diskText;
    e.isNew = false;
    emit('saved');
  }

  function firstVariant(e){
    const keys = Object.keys(e.def.variants);
    return keys.includes(e.def.defaultVariant) ? e.def.defaultVariant : keys[0] || null;
  }

  function open(id, vk){
    const e = entries.get(id);
    if (!e) return;
    cur = e;
    variantKey = vk && e.def.variants[vk] ? vk : firstVariant(e);
    selection = [];
    vertex = null;
    emit('open');
  }

  // ---------- Current state ----------
  const current = () => cur;
  const def = () => cur && cur.def;
  const variantName = () => variantKey;
  const variant = () => (cur && variantKey && cur.def.variants[variantKey]) || null;
  const shapes = () => (variant() ? variant().shapes : []);

  function selectVariant(vk){
    if (!cur || !cur.def.variants[vk]) return;
    variantKey = vk;
    selection = [];
    vertex = null;
    emit('open');
  }

  // ---------- Selection ----------
  function clampSelection(){
    const n = shapes().length;
    selection = selection.filter(i => i < n);
    if (selection.length !== 1 || shapes()[selection[0]].type !== 'path') vertex = null;
    else if (vertex != null && vertex >= shapes()[selection[0]].verts.length) vertex = null;
  }
  const getSelection = () => selection.slice();
  const selectedShapes = () => selection.map(i => shapes()[i]).filter(Boolean);
  function select(indices, { vertex: v = null } = {}){
    selection = [...new Set(indices)].sort((a, b) => a - b);
    vertex = v;
    clampSelection();
    emit('select');
  }
  const getVertex = () => vertex;

  // ---------- Edits / undo ----------
  const state = () => JSON.stringify({ def: cur.def, variantKey, selection, vertex });
  function restore(json){
    const s = JSON.parse(json);
    cur.def = s.def;
    variantKey = s.def.variants[s.variantKey] ? s.variantKey : firstVariant(cur);
    selection = s.selection;
    vertex = s.vertex;
    clampSelection();
  }
  function record(snap){
    if (snap === state()) return false;
    cur.undo.push(snap);
    if (cur.undo.length > UNDO_LIMIT) cur.undo.shift();
    cur.redo.length = 0;
    return true;
  }

  // fn(variant, def) mutates in place. source: who made the edit ('code'
  // = the code tab, which must not be rewritten under the cursor).
  function change(fn, { source } = {}){
    if (!cur) return;
    const snap = state();
    fn(variant(), cur.def);
    clampSelection();
    if (record(snap)) emit('edit', source);
  }

  let gesture = null;
  function begin(){ if (cur) gesture = state(); }
  function live(fn){
    if (!cur) return;
    fn(variant(), cur.def);
    emit('live');
  }
  function end(){
    if (!cur || gesture == null) return;
    const snap = gesture;
    gesture = null;
    clampSelection();
    if (record(snap)) emit('edit');
  }
  function cancel(){
    if (!cur || gesture == null) return;
    restore(gesture);
    gesture = null;
    emit('edit');
  }

  function undo(){
    if (!cur || !cur.undo.length) return;
    cur.redo.push(state());
    restore(cur.undo.pop());
    emit('edit');
  }
  function redo(){
    if (!cur || !cur.redo.length) return;
    cur.undo.push(state());
    restore(cur.redo.pop());
    emit('edit');
  }

  // Replaces the whole definition (the code tab, SVG import).
  function replaceDef(newDef, { source } = {}){
    change((v, d) => {
      for (const k of Object.keys(d)) delete d[k];
      Object.assign(d, clone(newDef));
      if (!d.variants[variantKey]) variantKey = firstVariant(cur);
    }, { source });
  }

  // Variant-level operations (inside one undo step each).
  function addVariant(key, data){
    change((v, d) => { d.variants[key] = data; variantKey = key; selection = []; });
    emit('open');
  }
  function renameVariant(from, to){
    change((v, d) => {
      const out = {};
      for (const [k, val] of Object.entries(d.variants)) out[k === from ? to : k] = val;
      d.variants = out;
      if (d.defaultVariant === from) d.defaultVariant = to;
      if (variantKey === from) variantKey = to;
    });
  }
  function deleteVariant(key){
    change((v, d) => {
      delete d.variants[key];
      if (d.defaultVariant === key) d.defaultVariant = Object.keys(d.variants)[0];
      if (variantKey === key) { variantKey = firstVariant(cur); selection = []; }
    });
    emit('open');
  }

  return {
    on, emit, addEntry, list, entry, isDirty, markSaved, open, current, def, variantName,
    variant, shapes, selectVariant, getSelection, selectedShapes, select, getVertex,
    change, begin, live, end, cancel, undo, redo, replaceDef, addVariant, renameVariant,
    deleteVariant, clone,
  };
})();
