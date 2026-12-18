// ============================================================================
// UI app: project save/load + event wiring. Serializes every raw form
// field plus each instance list's raw items — i.e. exactly what the user
// typed/selected, not the resolved geometry (positions, contours) that's
// derived from it — so a loaded project re-derives its drawing the same
// way a freshly-typed one would, including picking up any live defaults
// (underframe-linked insets etc) that were left blank on purpose. Ends by
// wiring every input/button to UI.render/UI.debouncedRender and firing the
// first render().
// ============================================================================

(function(){
  const el = UI.el;
  const inputs = UI.inputs;

  // v2: default tray is 'HOOK'; v1 files may omit the tray type, where the
  // old 60 cm tray was the default (see migration in applyProjectData).
  const PROJECT_FILE_VERSION = 2;
  const SIMPLE_INPUT_IDS = [
    'orderNumber', 'rectW', 'rectH', 'rectThickness', 'rTop', 'rBottom', 'rNotch',
    'tabletopShape', 'notchH', 'notchBottom', 'notchTop', 'notchShift',
    'cornerSide', 'cornerW', 'cornerD',
    'trapW', 'trapD', 'trapR', 'trapNotchOn',
    'underframeType', 'underframeInsetH', 'underframeInsetV', 'underframeShift',
    'cornerFrameLayout', 'cornerFrameInsetFront', 'cornerFrameShift',
    'dimensionsOn', 'woodTint',
    'frameArticle', 'orderExtras', 'orderComment',
  ];
  // A field the file lacks (saved before the field existed) gets the blank
  // form's value from index.html, so the previous project's values don't
  // end up in this one.
  function setBlank(input){
    if (input.type === 'checkbox') input.checked = input.defaultChecked;
    else if (input.id === 'underframeType') input.value = UNDERFRAME_DEFAULT_TYPE;
    else if (input.tagName === 'SELECT') input.selectedIndex = Math.max(0, [...input.options].findIndex(o => o.defaultSelected));
    else input.value = input.defaultValue;
  }

  function buildProjectData(){
    const values = {};
    for (const id of SIMPLE_INPUT_IDS) {
      const input = el(id);
      values[id] = input.type === 'checkbox' ? input.checked : input.value;
    }
    // Still written for editors from before the shape select (they only
    // know ergo or not); applyProjectData reads it from such files.
    values.notchOn = values.tabletopShape === 'ergo';
    return {
      fileType: 'tabletop-layout-project',
      version: PROJECT_FILE_VERSION,
      values,
      instances: Object.fromEntries(UI.ELEMENT_MANAGERS.map(({ key, mgr }) => [key, mgr.items])),
    };
  }

  // The file's text: the form plus `drawn`, what its drawing is right now
  // (js/core/drawing-stamp.js). `drawn` is only in files: drafts, the undo
  // history and share links are the form alone.
  function projectJson(data){
    return JSON.stringify({ ...(data || buildProjectData()), drawn: currentStamp() }, null, 2);
  }
  function currentStamp(){
    const p = UI.readParams();
    return DrawingStamp.of(p.W > 0 && p.H > 0 ? Drawing.build(p, true) : []);
  }

  // What the app draws differently than when the open file was saved:
  // { at, list: DrawingStamp.compare(...) }, or null. Kept until the project
  // is saved (then the file describes today's drawing) or another is opened.
  let drawingChanges = null;
  function setDrawingChanges(changes){
    drawingChanges = changes && changes.list && changes.list.length ? changes : null;
  }

  // Browser download of the project file — the fallback when no projects
  // folder is connected (see app-projects-folder.js).
  function downloadProject(){
    const json = projectJson();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = UI.sanitizeFilename(inputs.orderNumber.value) + '.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setDrawingChanges(null);
    UI.refreshChecks();
  }

  // opts.keepView: leave zoom/pan as they are (undo/redo of the same project).
  function applyProjectData(data, opts = {}){
    if (!data || data.fileType !== 'tabletop-layout-project' || !data.values) {
      throw new Error('Файл не похож на проект столешницы.');
    }
    // Files from before the shape select only say ergo or not (notchOn);
    // the other shapes always have tabletopShape.
    const values = { ...data.values };
    if (!('tabletopShape' in values)) values.tabletopShape = values.notchOn === false ? 'rect' : 'ergo';
    data = { ...data, values };
    for (const id of SIMPLE_INPUT_IDS) {
      const input = el(id);
      if (!(id in data.values)) { setBlank(input); continue; }
      const val = data.values[id];
      if (input.type === 'checkbox') input.checked = !!val;
      else input.value = val === null || val === undefined ? '' : val;
    }
    const inst = data.instances || {};
    // Migrate pre-list top-notch projects: older files (before top
    // notches became a repeatable list) stored a single notch as plain
    // fields on `values` (topNotchType/topNotchWidth/topNotchOffset/
    // rTopNotch) instead of an `instances.topNotches` array. If this file
    // predates the list (no topNotches array present at all) but has a
    // real configured notch in the old fields, turn it into a one-item
    // list so the loaded drawing matches what the old file actually
    // showed, instead of silently losing that notch.
    if (!inst.topNotches) {
      const v = data.values;
      const oldType = v && v.topNotchType;
      const oldWidth = v && parseFloat(v.topNotchWidth);
      if ((oldType === 'tslot' || oldType === 'rect') && oldWidth > 0) {
        inst.topNotches = [{
          type: oldType,
          width: oldWidth,
          offset: parseFloat(v.topNotchOffset) || 0,
          r: parseFloat(v.rTopNotch) || 0,
        }];
      }
    }
    // Migrate v1 files: pin the old default tray type so it doesn't
    // silently become 'HOOK'.
    if (!(data.version >= 2) && Array.isArray(inst.trays)) {
      inst.trays = inst.trays.map(t => (t && !t.type) ? { ...t, type: '60' } : t);
    }
    // A pull-out saved without a type was drawn as 'standard' (the old
    // default, now hidden; the default is 'drawer610'): pin it (DSK1152).
    if (Array.isArray(inst.pullouts)) {
      inst.pullouts = inst.pullouts.map(t => (t && !t.type) ? { ...t, type: 'standard' } : t);
    }
    for (const { key, mgr } of UI.ELEMENT_MANAGERS) mgr.setItems(inst[key]);
    if (!opts.keepView) {
      setDrawingChanges(data.drawn ? { at: data.drawn.at, list: DrawingStamp.compare(data.drawn, currentStamp()) } : null);
      if (drawingChanges) UI.openIssuesOnce();
    }
    UI.render();
    // A loaded project is a new drawing — any zoom/pan left over from
    // whatever was on screen before shouldn't carry over onto it.
    if (UI.resetZoom && !opts.keepView) UI.resetZoom();
  }

  // An ERP order with several tables: one project holds one table, so ask
  // which. Returns an index, or null if the user cancelled.
  function pickTable(order, labels){
    const list = labels.map((text, i) => `${i + 1} — ${text}`).join('\n');
    for (;;) {
      const answer = prompt(`В заказе ${order} несколько столов. Какой загрузить?\n${list}`, '1');
      if (answer === null) return null;
      const n = Number(answer.trim());
      if (Number.isInteger(n) && n >= 1 && n <= labels.length) return n - 1;
    }
  }

  function loadProject(file){
    const reader = new FileReader();
    reader.onload = () => {
      try {
        // Accepts this app's own project files and the deskos.ru
        // configurator's export (JSON or share link) — see
        // configurator-import.js.
        const parsed = ConfiguratorImport.parseText(reader.result, { pickTable });
        if (!parsed) return; // cancelled
        const { data, warnings } = parsed;
        UI.applyProjectData(data);
        // A file picked or dropped by hand isn't tied to the projects
        // folder: "Сохранить" will write it to <order>/<order>.json there,
        // asking first if that file already exists and isn't this very file
        // (app-projects-folder.js).
        if (UI.setProjectLink) UI.setProjectLink(null, { sourceText: reader.result });
        if (warnings.length) alert('Проект загружен, но:\n• ' + warnings.join('\n• '));
      } catch (err) {
        alert('Не удалось загрузить проект: ' + err.message);
      }
    };
    reader.onerror = () => alert('Не удалось прочитать файл.');
    reader.readAsText(file);
  }

  Object.values(inputs).forEach(inp => {
    inp.addEventListener('input', UI.debouncedRender);
    inp.addEventListener('change', UI.debouncedRender);
  });
  el('exportMainBtn').addEventListener('click', () => UI.runExport('png'));
  el('exportMenuToggle').addEventListener('click', (e) => {
    e.stopPropagation();
    UI.toggleExportMenu();
  });
  el('exportMenu').querySelectorAll('button[data-format]').forEach(btn => {
    btn.addEventListener('click', () => UI.runExport(btn.dataset.format));
  });
  document.addEventListener('click', (e) => {
    if (!el('exportSplit').contains(e.target)) UI.closeExportMenu();
  });
  // saveProjectBtn is wired in app-projects-folder.js (folder or download).
  el('loadProjectBtn').addEventListener('click', () => el('loadProjectInput').click());
  el('loadProjectInput').addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    if (file) loadProject(file);
    e.target.value = ''; // allow re-selecting the same file later
  });

  // ---------- Drag'n'drop project loading ----------
  // Dropping a .json file anywhere on the page loads it through the exact
  // same path as the "Загрузить" button (loadProject -> ConfiguratorImport
  // -> applyProjectData), so own project files and deskos.ru configurator
  // exports both work. The overlay (#dropOverlay in index.html) is shown
  // only when the dragged thing actually looks like a file — dragging text
  // or internal selections shouldn't trigger it. dragDepth counts nested
  // dragenter/dragleave pairs (every element the cursor crosses fires its
  // own pair), so the overlay hides only when the outermost drag leaves.
  let dragDepth = 0;
  const hasFiles = (e) => Array.from(e.dataTransfer ? e.dataTransfer.types || [] : [])
                               .includes('Files');
  window.addEventListener('dragenter', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth++;
    document.body.classList.add('dragover');
  });
  window.addEventListener('dragover', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault(); // required, otherwise the browser blocks 'drop'
    e.dataTransfer.dropEffect = 'copy';
  });
  window.addEventListener('dragleave', () => {
    if (--dragDepth <= 0) { dragDepth = 0; document.body.classList.remove('dragover'); }
  });
  window.addEventListener('drop', (e) => {
    dragDepth = 0;
    document.body.classList.remove('dragover');
    if (!hasFiles(e)) return;
    e.preventDefault(); // without this the browser would navigate to the file
    const file = e.dataTransfer.files && e.dataTransfer.files[0];
    if (!file) return;
    if (!/\.json$/i.test(file.name) && file.type !== 'application/json') {
      alert('Можно перетащить только JSON-файл проекта.');
      return;
    }
    loadProject(file);
  });

  // Exposed for app-state.js: URL-share/sessionStorage/reset use the exact
  // same "raw form values + raw instance arrays" serialization as the
  // JSON project file, and applying it goes through the same migration
  // path (old single-notch fields -> topNotches list, etc). The initial
  // UI.render() call itself is left to app-state.js, since it's the one
  // that decides whether the very first paint should come from a shared
  // URL, this tab's own session draft, or the blank defaults already
  // sitting in the form.
  UI.buildProjectData = buildProjectData;
  UI.applyProjectData = applyProjectData;
  UI.projectJson = projectJson;
  UI.downloadProject = downloadProject;
  UI.drawingChanges = () => drawingChanges;
  UI.setDrawingChanges = setDrawingChanges;
})();
