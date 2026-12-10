// ============================================================================
// Export.DXF — Drawing -> DXF R12 (AC1009) text. R12 was chosen (over the
// newer LWPOLYLINE-based R2000+) because it only needs HEADER + TABLES +
// ENTITIES with simple name references — no owner-handle bookkeeping — and
// is read by effectively every DXF-capable tool. Each layer gets its own
// POLYLINE per contour, grouped under a proper LAYER table so names/colors
// appear correctly in any CAD layer manager, including layers with no
// geometry yet (reserved for planned features).
// ============================================================================
const ExportDXF = (() => {
  const ARC_SEGMENTS_PER_CIRCLE = 128; // keeps tessellated arcs visually smooth

  // Non-ASCII text. R12 has no UTF-8: a reader decodes strings with the
  // code page named in $DWGCODEPAGE (and assumes a Western one without it),
  // so text with Cyrillic is written as ANSI_1251: build(..., {cyrillic:
  // true}) adds the header and escapes what cp1251 lacks, toBytes() encodes
  // the result. Ø/°/± become the standard %%c/%%d/%%p codes, anything else
  // outside cp1251 a \U+XXXX escape (both understood by AutoCAD and most
  // other readers).
  const CP1251_HIGH = // characters of bytes 0x80-0xBF (0x98 is unused in cp1251)
    '\u0402\u0403\u201a\u0453\u201e\u2026\u2020\u2021\u20ac\u2030\u0409\u2039\u040a\u040c\u040b\u040f' +
    '\u0452\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u0098\u2122\u0459\u203a\u045a\u045c\u045b\u045f' +
    '\u00a0\u040e\u045e\u0408\u00a4\u0490\u00a6\u00a7\u0401\u00a9\u0404\u00ab\u00ac\u00ad\u00ae\u0407' +
    '\u00b0\u00b1\u0406\u0456\u0491\u00b5\u00b6\u00b7\u0451\u2116\u0454\u00bb\u0458\u0405\u0455\u0457';
  function cp1251Byte(ch){
    const c = ch.charCodeAt(0);
    if (c < 0x80) return c;
    if (c >= 0x410 && c <= 0x44F) return c - 0x410 + 0xC0; // А..я
    const i = CP1251_HIGH.indexOf(ch);
    return i >= 0 && ch !== '\ufffd' ? 0x80 + i : -1;
  }
  const SPECIAL = { '\u00d7': 'x', '\u00d8': '%%c', '\u00f8': '%%c', '\u2300': '%%c', '\u00b0': '%%d', '\u00b1': '%%p' };
  function escapeText(text){
    let out = '';
    for (const ch of String(text)) {
      if (SPECIAL[ch]) out += SPECIAL[ch];
      else if (ch.length === 1 && cp1251Byte(ch) >= 0) out += ch;
      else out += '\\U+' + ch.codePointAt(0).toString(16).toUpperCase().padStart(4, '0');
    }
    return out;
  }
  // A string from build(..., {cyrillic: true}) as cp1251 bytes.
  function toBytes(str){
    const bytes = new Uint8Array(str.length);
    for (let i = 0; i < str.length; i++) {
      const b = cp1251Byte(str[i]);
      bytes[i] = b >= 0 ? b : 0x3F; // '?': escapeText leaves nothing unmapped
    }
    return bytes;
  }

  function buildLayerTable(add){
    const layers = Layers.all().filter(l => !l.cnc);
    add(0,'SECTION'); add(2,'TABLES');
    add(0,'TABLE'); add(2,'LAYER'); add(70, layers.length);
    for (const layer of layers){
      add(0,'LAYER');
      add(2, layer.name);
      add(70, 0);
      add(62, layer.color);
      add(6, 'CONTINUOUS');
    }
    add(0,'ENDTAB');
    add(0,'ENDSEC');
  }

  function buildEntities(add, entries, texts, cyrillic){
    add(0,'SECTION'); add(2,'ENTITIES');
    for (const { contour, layer, closed = true } of entries){
      // An entry referencing a layer not in the registry still gets
      // written out (using the raw layer string as its DXF layer name)
      // rather than silently reassigned to a known layer or dropped —
      // the person sees this case highlighted in the on-screen preview
      // (see RenderSVG's own unknown-layer handling) so they can fix the
      // element that produced it; the export just needs to not crash.
      const known = Layers.get(layer);
      const layerName = known ? known.name : layer;
      const points = Geo.tessellateContour(contour, ARC_SEGMENTS_PER_CIRCLE, closed);

      add(0,'POLYLINE');
      add(8, layerName);
      add(66,1);   // "vertices follow" marker, required for POLYLINE
      add(70, closed ? 1 : 0);
      add(40,0);   // default start width
      add(41,0);   // default end width

      for (const pt of points){
        add(0,'VERTEX');
        add(8, layerName);
        add(10, Geo.cleanRound(pt.x).toFixed(4));
        add(20, Geo.cleanRound(pt.y).toFixed(4));
        add(30, 0);
      }

      add(0,'SEQEND');
      add(8, layerName);
    }

    const TEXT_HEIGHT_MM = 21;
    for (const { x, y, text, angle = 0, height = TEXT_HEIGHT_MM, align = 'center' } of (texts || [])){
      const cx = Geo.cleanRound(x), cy = Geo.cleanRound(y);
      add(0,'TEXT');
      add(8, Layers.get('DIMENSIONS').name);
      add(10, cx.toFixed(4));
      add(20, cy.toFixed(4));
      add(30, 0);
      add(40, height);
      add(1, cyrillic ? escapeText(text) : text);
      add(50, (angle * 180 / Math.PI).toFixed(4)); // DXF rotation is degrees, CCW from X-axis — matches our CAD angle convention directly, no flip needed
      add(72, align === 'left' ? 0 : align === 'right' ? 2 : 1); // horizontal alignment (center by default)
      add(73, 2); // vertical alignment: middle — matches the SVG side's dominant-baseline="central", so (x,y) means the text's true geometric center in both outputs, not its baseline
      add(11, cx.toFixed(4)); // alignment point, required when 72/73 are nonzero
      add(21, cy.toFixed(4));
      add(31, 0);
    }

    add(0,'ENDSEC');
  }

  function build(entries, texts, { cyrillic = false } = {}){
    const lines = [];
    const add = (code, value) => { lines.push(String(code)); lines.push(String(value)); };

    add(0,'SECTION'); add(2,'HEADER');
    add(9,'$ACADVER'); add(1,'AC1009');
    if (cyrillic) { add(9,'$DWGCODEPAGE'); add(3,'ANSI_1251'); }
    add(0,'ENDSEC');

    buildLayerTable(add);
    buildEntities(add, entries, texts, cyrillic);

    add(0,'EOF');
    return lines.join('\r\n') + '\r\n';
  }

  function downloadAs(entries, filename, texts){
    let name = (filename || 'panel').trim();
    if (!name) name = 'panel';
    if (!/\.dxf$/i.test(name)) name += '.dxf';

    const dxfText = build(entries, texts);
    const blob = new Blob([dxfText], { type: 'application/dxf' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return { build, downloadAs, toBytes, escapeText };
})();
