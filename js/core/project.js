// ============================================================================
// Project — a project without the form: its fields, how a file of any age is
// read, and how it becomes the parameters (`p`) every drawing, check and
// export is made from. The form (js/ui/) only shows and edits these values;
// tools read a file and build everything in Node through the same functions.
//
//   Project.load(fileData) -> { values, instances }   complete, migrated
//   Project.params({ values, instances }) -> p        resolved, for Drawing.build etc.
//   Project.toFile({ values, instances }) -> fileData
//
// `values` are the form's fields as text (or true/false), `instances` the
// lists of elements as entered: what was left blank stays blank (null) and is
// worked out by params() with the rules of js/elements/logic/placement.js.
//
// A new form field: one line in FIELDS, its <input id> in index.html and, if
// geometry needs it, a line in params(). Pure functions, no DOM.
// ============================================================================
const Project = (() => {
  const FILE_TYPE = 'tabletop-layout-project';
  // v2: default tray is 'HOOK'; v1 files may omit the tray type, where the
  // old 60 cm tray was the default (see migrateInstances).
  const FILE_VERSION = 2;

  // In the order they are saved. `value` is a new project's, and what a file
  // saved before the field existed gets. `orderData`: saved with the project,
  // nothing is drawn from it.
  /** @type {{ id: string, type: string, value: any, options?: () => string[], orderData?: boolean }[]} */
  const FIELDS = [
    { id: 'orderNumber', type: 'text', value: 'DSK' },
    { id: 'rectW', type: 'number', value: '1500' },
    { id: 'rectH', type: 'number', value: '700' },
    { id: 'rectThickness', type: 'select', value: '30', options: () => ['30', '40'] },
    { id: 'rTop', type: 'number', value: '5' },
    { id: 'rBottom', type: 'number', value: '50' },
    { id: 'rNotch', type: 'number', value: '50' },
    { id: 'tabletopShape', type: 'select', value: 'ergo', options: () => ['rect', 'ergo', 'corner', 'trapezoid'] },
    { id: 'notchH', type: 'number', value: '50' },
    { id: 'notchBottom', type: 'number', value: '680' },
    { id: 'notchTop', type: 'number', value: '570' },
    { id: 'notchShift', type: 'number', value: '0' },
    { id: 'cornerSide', type: 'select', value: 'right', options: () => ['right', 'left'] },
    { id: 'cornerW', type: 'number', value: '1000' },
    { id: 'cornerD', type: 'number', value: '300' },
    { id: 'trapW', type: 'number', value: '420' },
    { id: 'trapD', type: 'number', value: '140' },
    { id: 'trapR', type: 'number', value: '50' },
    { id: 'trapNotchOn', type: 'bool', value: true },
    { id: 'underframeType', type: 'select', value: 'Rival-Home', options: () => ['none', ...Object.keys(Elements.def('underframe').variants)] },
    { id: 'underframeInsetH', type: 'number', value: '50' },
    { id: 'underframeInsetV', type: 'number', value: '0' },
    { id: 'underframeShift', type: 'number', value: '0' },
    { id: 'cornerFrameLayout', type: 'select', value: '', options: () => ['', 'left', 'leftSide', 'right', 'rightSide'] },
    { id: 'cornerFrameInsetFront', type: 'number', value: '50' },
    { id: 'cornerFrameShift', type: 'number', value: '0' },
    { id: 'dimensionsOn', type: 'bool', value: true },
    { id: 'woodTint', type: 'select', value: 'natural', options: () => ['natural', 'white', 'honey', 'walnut', 'wenge', 'gray'], orderData: true },
    { id: 'frameArticle', type: 'text', value: '', orderData: true },
    { id: 'orderExtras', type: 'lines', value: '', orderData: true },
    { id: 'orderComment', type: 'lines', value: '', orderData: true },
  ];

  // A value as the form's own input would hold it: an input drops what it
  // can't hold, so a file reads the same with and without a form.
  function clean(field, v){
    if (field.type === 'bool') return !!v;
    const s = v === null || v === undefined ? '' : String(v);
    if (field.type === 'number') return /^-?(\d+(\.\d+)?|\.\d+)(e[+-]?\d+)?$/i.test(s.trim()) ? s.trim() : '';
    if (field.type === 'select') return field.options().includes(s) ? s : '';
    if (field.type === 'lines') return s.replace(/\r\n?/g, '\n');
    return s.replace(/[\r\n]/g, '');
  }

  const isFile = (data) => !!data && data.fileType === FILE_TYPE && !!data.values;

  function migrateInstances(data){
    const inst = { ...(data.instances || {}) };
    // Before top notches became a list, a single one was plain fields.
    if (!inst.topNotches) {
      const v = data.values, width = parseFloat(v.topNotchWidth);
      if ((v.topNotchType === 'tslot' || v.topNotchType === 'rect') && width > 0) {
        inst.topNotches = [{ type: v.topNotchType, width, offset: parseFloat(v.topNotchOffset) || 0, r: parseFloat(v.rTopNotch) || 0 }];
      }
    }
    // v1 files: pin the old default tray, so it doesn't become 'HOOK'.
    if (!(data.version >= 2) && Array.isArray(inst.trays)) {
      inst.trays = inst.trays.map(t => (t && !t.type) ? { ...t, type: '60' } : t);
    }
    // A pull-out saved without a type was drawn as 'standard' (the old
    // default, now hidden; the default is 'drawer610'): pin it (DSK1152).
    if (Array.isArray(inst.pullouts)) {
      inst.pullouts = inst.pullouts.map(t => (t && !t.type) ? { ...t, type: 'standard' } : t);
    }
    return inst;
  }

  /** @param {any} data a project file of any age @returns {ProjectState} */
  function load(data){
    if (!isFile(data)) throw new Error('Файл не похож на проект столешницы.');
    const given = { ...data.values };
    // Files from before the shape select only say ergo or not (notchOn);
    // the other shapes always have tabletopShape.
    if (!('tabletopShape' in given)) given.tabletopShape = given.notchOn === false ? 'rect' : 'ergo';
    const values = Object.fromEntries(FIELDS.map(f => [f.id, f.id in given ? clean(f, given[f.id]) : f.value]));
    const inst = migrateInstances(data);
    const instances = Object.fromEntries(Placement.keys().map(key => [key, Placement.complete(key, inst[key])]));
    return { values, instances };
  }

  /** @param {ProjectState} project */
  function toFile({ values, instances }){
    return {
      fileType: FILE_TYPE,
      version: FILE_VERSION,
      // notchOn is still written for editors from before the shape select
      // (they only know ergo or not); load() reads it from such files.
      values: { ...values, notchOn: values.tabletopShape === 'ergo' },
      instances,
    };
  }

  // A new project: two pults of the default underframe at its legs, their
  // insets blank so they follow it.
  function blank(){
    return toFile(load({
      fileType: FILE_TYPE, version: FILE_VERSION, values: { tabletopShape: 'ergo' },
      instances: { pults: [{ type: 'rivalHome', anchor: 'bottomRight' }, { type: 'rivalHome', anchor: 'bottomLeft' }] },
    }));
  }

  // The ergo notch: the 'ergo' shape, or a trapezoid that has it ticked.
  const hasErgoNotch = (values) => values.tabletopShape === 'ergo' || (values.tabletopShape === 'trapezoid' && values.trapNotchOn);
  // The chosen underframe is a corner one (its own fields place it).
  function isCornerFrame(values){
    const variant = Elements.def('underframe').variants[values.underframeType];
    return !!(variant && variant.corner);
  }

  /** @param {ProjectState} project @returns {Params} */
  function params({ values: v, instances }){
    const num = (id) => parseFloat(v[id]) || 0;
    const notchOn = hasErgoNotch(v);
    /** @type {Params} */
    const p = {
      W: num('rectW'),
      H: num('rectH'),
      thickness: num('rectThickness'),
      rTop: num('rTop'),
      rBottom: num('rBottom'),
      rNotch: num('rNotch'),
      tabletopShape: v.tabletopShape,
      notchOn,
      notchH: num('notchH'),
      notchBottom: num('notchBottom'),
      notchTop: num('notchTop'),
      // The notch's centre to the right of the tabletop's (negative: left).
      notchShift: notchOn ? num('notchShift') : 0,
      underframeType: v.underframeType,
      underframeInsetH: num('underframeInsetH'),
      underframeInsetV: num('underframeInsetV'),
      // To the right; a corner frame or none has no such shift.
      underframeShift: v.underframeType === 'none' || isCornerFrame(v) ? 0 : num('underframeShift'),
      cornerFrameLayout: v.cornerFrameLayout,
      cornerFrameInsetFront: num('cornerFrameInsetFront'),
      cornerFrameShift: num('cornerFrameShift'),
      dimensionsOn: v.dimensionsOn,
      // Corner tabletop: { side, w, d } — the rectangle cut out of the front
      // edge (see tabletopCornerCut in js/elements/logic/tabletop.js, which
      // also drops one that doesn't fit). Same field the deskos.ru
      // configurator's own export carries.
      cornerCut: v.tabletopShape === 'corner'
        ? { side: v.cornerSide === 'left' ? 'left' : 'right', w: num('cornerW'), d: num('cornerD') } : null,
      // Trapezoid: the slanted cuts at the back corners (tabletopTrapCut).
      trapCut: v.tabletopShape === 'trapezoid' ? { w: num('trapW'), d: num('trapD'), r: num('trapR') } : null,
    };
    // The lists in Placement's order: a rule may read the ones before it.
    for (const key of Placement.keys()) p[key] = Placement.resolve(key, instances[key] || [], p);
    return p;
  }

  return { FIELDS, load, toFile, blank, params, hasErgoNotch, isCornerFrame };
})();
