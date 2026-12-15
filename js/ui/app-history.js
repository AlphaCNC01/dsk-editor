// ============================================================================
// UI app: undo / redo — Ctrl+Z, Ctrl+Y or Ctrl+Shift+Z (by key position,
// so the Russian layout works too). The history is a list of whole-project
// snapshots (UI.buildProjectData, the same as a saved file), taken a moment
// after every change settles: a typed "150" is one step, not three.
//
// Opening another project (file, folder, share link) starts a new history:
// undo never brings back a different project than the one the save button
// is tied to. In a plain text field (order number, comments) Ctrl+Z is the
// browser's own text undo.
// ============================================================================

(function(){
  const LIMIT = 200;
  const SETTLE_MS = 500;
  const el = UI.el;

  let undoStack = [];
  let redoStack = [];
  let current = null;   // snapshot (JSON) of the state on screen
  let timer = null;
  let restoring = false;

  const snapshot = () => JSON.stringify(UI.buildProjectData());

  function commit(){
    clearTimeout(timer);
    timer = null;
    const now = snapshot();
    if (current === null) { current = now; return; }
    if (now === current) return;
    undoStack.push(current);
    if (undoStack.length > LIMIT) undoStack.shift();
    redoStack = [];
    current = now;
  }

  function reset(){
    clearTimeout(timer);
    timer = null;
    undoStack = [];
    redoStack = [];
    current = snapshot();
  }

  // Which field had the cursor, to put it back after the form is rebuilt.
  function focusKey(){
    const a = document.activeElement;
    if (!a || !el('controls').contains(a)) return null;
    if (a.id) return `#${a.id}`;
    const list = a.closest('[id$="List"]');
    return list && a.dataset.field ? `#${list.id} [data-field="${a.dataset.field}"][data-idx="${a.dataset.idx}"]` : null;
  }

  function restore(state){
    const focus = focusKey();
    const scroll = el('controls').scrollTop;
    restoring = true;
    try { applyProjectData(JSON.parse(state), { keepView: true }); }
    finally { restoring = false; }
    current = state;
    el('controls').scrollTop = scroll;
    const field = focus && document.querySelector(focus);
    if (field) field.focus({ preventScroll: true });
    if (UI.saveDraftLocally) UI.saveDraftLocally();
    if (UI.updateSaveIndicator) UI.updateSaveIndicator();
  }

  function undo(){
    if (timer) commit();
    if (!undoStack.length) return false;
    redoStack.push(current);
    restore(undoStack.pop());
    return true;
  }
  function redo(){
    if (timer) commit();
    if (!redoStack.length) return false;
    undoStack.push(current);
    restore(redoStack.pop());
    return true;
  }

  // Every other caller of applyProjectData loads a project: new history.
  const applyProjectData = UI.applyProjectData;
  UI.applyProjectData = function(data, opts){
    const out = applyProjectData(data, opts);
    if (!restoring) reset();
    return out;
  };

  UI.onRender(() => {
    if (restoring) return;
    clearTimeout(timer);
    timer = setTimeout(commit, SETTLE_MS);
  });

  const isTextField = (t) => t && (t.tagName === 'TEXTAREA' || (t.tagName === 'INPUT' && t.type === 'text'));
  document.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || isTextField(e.target)) return;
    const isUndo = e.code === 'KeyZ' && !e.shiftKey;
    const isRedo = e.code === 'KeyY' || (e.code === 'KeyZ' && e.shiftKey);
    if (!isUndo && !isRedo) return;
    e.preventDefault();
    if (isUndo) undo(); else redo();
  });

  UI.undo = undo;
  UI.redo = redo;
})();
