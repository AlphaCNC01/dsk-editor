// ============================================================================
// ElementFile — writes an element definition (see defineElement in
// js/core/elements.js) as the full text of its js/elements/*.js file.
// The geometry editor saves through this, tools/ scripts too, so every
// element file has one stable layout and a re-save of unchanged data gives
// an identical file:
//   - one shape per line; a path puts each vertex on its own line;
//   - keys in a fixed order, then any other keys in their own order;
//   - numbers rounded (coordinates 4 decimals, bulges 8), no -0;
//   - `notes` as a template literal, so multi-line text stays readable.
// Pure function of the data, no DOM, also runs in Node.
// ============================================================================
const ElementFile = (() => {
  const HEADER =
`// Element data file: geometry and metadata only, one defineElement() call.
// Edit it in the geometry editor (geometry-editor/index.html) or by hand,
// keeping this layout: the editor rewrites the whole file on save.
// Format: js/elements/GUIDE.md, shapes: js/core/shapes.js.
`;

  const DEF_ORDER = ['id', 'paramsKey', 'defaultVariant', 'notes', 'pocketLayers', 'ui', 'params', 'variants'];
  const VARIANT_ORDER = ['sku', 'label', 'hidden', 'supplierSku', 'supplierMark', 'notes'];
  const SHAPE_ORDER = {
    rect:   ['type', 'name', 'x', 'y', 'w', 'h', 'r', 'angle', 'layer'],
    circle: ['type', 'name', 'x', 'y', 'd', 'layer'],
    slot:   ['type', 'name', 'x', 'y', 'w', 'd', 'angle', 'layer'],
    hole:   ['type', 'name', 'x', 'y', 'kind'],
    path:   ['type', 'name', 'layer'],          // verts written last, one per line
  };
  // Optional shape fields left out when they hold their default.
  const SHAPE_DEFAULTS = { r: 0, angle: 0 };

  function num(n, decimals = 4){
    const r = parseFloat(Number(n || 0).toFixed(decimals));
    return String(Object.is(r, -0) ? 0 : r);
  }

  const IDENT = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
  const key = (k) => IDENT.test(k) ? k : quote(k);
  function quote(s){
    return "'" + String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n') + "'";
  }
  function template(s){
    return '`' + String(s).replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${') + '`';
  }

  // Plain value on one line (ui defaults, cableNode, ...).
  function inline(v){
    if (v === null || v === undefined) return 'null';
    if (typeof v === 'number') return num(v, 8);
    if (typeof v === 'string') return quote(v);
    if (typeof v === 'boolean') return String(v);
    if (Array.isArray(v)) return '[' + v.map(inline).join(', ') + ']';
    const entries = Object.entries(v).filter(([, x]) => x !== undefined);
    if (!entries.length) return '{}';
    return '{ ' + entries.map(([k, x]) => `${key(k)}: ${inline(x)}`).join(', ') + ' }';
  }

  function ordered(obj, order, skip = []){
    const keys = order.filter(k => k in obj);
    for (const k of Object.keys(obj)) if (!keys.includes(k) && !skip.includes(k)) keys.push(k);
    return keys.filter(k => !skip.includes(k) && obj[k] !== undefined);
  }

  function vert(v){
    return `{ x: ${num(v.x)}, y: ${num(v.y)}, bulge: ${num(v.bulge, 8)} }`;
  }

  function shapeFields(s){
    const order = SHAPE_ORDER[s.type] || ['type', 'name'];
    return ordered(s, order, ['verts'])
      .filter(k => !(k in SHAPE_DEFAULTS && s[k] === SHAPE_DEFAULTS[k]))
      .map(k => `${key(k)}: ${typeof s[k] === 'number' ? num(s[k]) : inline(s[k])}`);
  }

  function shape(s, indent){
    const fields = shapeFields(s);
    if (s.type !== 'path') return `${indent}{ ${fields.join(', ')} },`;
    const pad = indent + '  ';
    return `${indent}{ ${fields.join(', ')}, verts: [\n`
      + s.verts.map(v => `${pad}${vert(v)},`).join('\n')
      + `\n${indent}] },`;
  }

  function variant(name, v, indent){
    const pad = indent + '  ';
    const lines = [`${indent}${key(name)}: {`];
    for (const k of ordered(v, VARIANT_ORDER, ['shapes'])) {
      lines.push(`${pad}${key(k)}: ${k === 'notes' ? template(v[k]) : inline(v[k])},`);
    }
    lines.push(`${pad}shapes: [`);
    for (const s of v.shapes) lines.push(shape(s, pad + '  '));
    lines.push(`${pad}],`);
    lines.push(`${indent}},`);
    return lines.join('\n');
  }

  function write(def){
    const lines = [HEADER + 'defineElement({'];
    for (const k of ordered(def, DEF_ORDER)) {
      if (k === 'variants') {
        lines.push('  variants: {');
        for (const [name, v] of Object.entries(def.variants)) lines.push(variant(name, v, '    '));
        lines.push('  },');
      } else if (k === 'params' && Array.isArray(def.params)) {
        lines.push('  params: [');
        for (const prm of def.params) lines.push(`    ${inline(prm)},`);
        lines.push('  ],');
      } else if (k === 'notes') {
        lines.push(`  notes: ${template(def.notes)},`);
      } else {
        lines.push(`  ${key(k)}: ${inline(def[k])},`);
      }
    }
    lines.push('});');
    return lines.join('\n') + '\n';
  }

  // Reads file text back into a definition, without touching the live
  // registry: runs the text with a stand-in defineElement that just
  // captures its argument. Element files are the project's own code (the
  // same text the app itself runs via <script>), so running them here is
  // no different from loading the page.
  function read(text){
    let captured = null;
    new Function('defineElement', text)((d) => { captured = d; return d.variants; });
    if (!captured) throw new Error('В файле нет вызова defineElement({...})');
    return captured;
  }

  // ---------- Registration of data files ----------
  // index.html, geometry-editor/index.html and sw.js each list every
  // js/elements/*.js data file between `elements:begin` / `elements:end`
  // marker lines. syncList rewrites that block of one of those files for
  // the given set of data files (paths like 'js/elements/pult.js'): files
  // already listed keep their place (order = UI section and drawing
  // order), new ones are appended, missing ones dropped.
  // `style`: 'html' (prefix '' or '../') or 'sw'.
  const REGISTRATIONS = [
    { path: 'index.html', style: 'html', prefix: '' },
    { path: 'geometry-editor/index.html', style: 'html', prefix: '../' },
    { path: 'sw.js', style: 'sw', prefix: '' },
  ];

  function syncList(text, files, { style, prefix = '' }){
    const eol = text.includes('\r\n') ? '\r\n' : '\n';
    const lines = text.split(/\r?\n/);
    const begin = lines.findIndex(l => l.includes('elements:begin'));
    const end = lines.findIndex(l => l.includes('elements:end'));
    if (begin < 0 || end < begin) throw new Error('нет маркеров elements:begin / elements:end');
    const indent = lines[begin].match(/^\s*/)[0];
    const fileOf = (l) => {
      const m = style === 'html' ? /src="(?:\.\.\/)?([^"]+)"/.exec(l) : /"([^"]+)"/.exec(l);
      return m && m[1];
    };
    const wanted = new Set(files);
    const kept = lines.slice(begin + 1, end).map(fileOf).filter(f => f && wanted.has(f));
    const order = [...kept, ...[...wanted].filter(f => !kept.includes(f)).sort()];
    const line = (f) => style === 'html'
      ? `${indent}<script defer src="${prefix}${f}"></script>`
      : `${indent}"${f}",`;
    const out = [...lines.slice(0, begin + 1), ...order.map(line), ...lines.slice(end)];
    return out.join(eol);
  }

  return { write, read, num, syncList, REGISTRATIONS };
})();
