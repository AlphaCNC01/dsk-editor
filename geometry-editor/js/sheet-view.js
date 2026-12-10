// ============================================================================
// SheetView — the «Чертёж» tab: the current variant's drawing sheet
// (js/core/element-sheet.js) with its options and exports: SVG, PNG, DXF,
// and print / save as PDF (the SVG is sized in mm, so a printout is true to
// scale when printed at 100 %).
// ============================================================================
const SheetView = (() => {
  const $ = (id) => document.getElementById(id);
  const opts = { format: 'auto', orientation: 'auto', scale: 'auto' };
  let sheet = null, active = false;

  function init(){
    const sc = $('sheetScale');
    sc.replaceChildren(new Option('авто', 'auto'), ...ElementSheet.SCALES.map(s => new Option(ElementSheet.scaleText(s), String(s))));
    const bind = (id, key) => { $(id).onchange = (e) => { opts[key] = e.target.value; render(); }; };
    bind('sheetFormat', 'format'); bind('sheetOrient', 'orientation'); bind('sheetScale', 'scale');
    $('sheetSvgBtn').onclick = () => save('svg');
    $('sheetPngBtn').onclick = () => save('png');
    $('sheetDxfBtn').onclick = () => save('dxf');
    $('sheetPrintBtn').onclick = print;
  }

  function show(on){
    active = on;
    $('sheetPane').hidden = !on;
    if (on) render();
  }

  function render(){
    if (!active || !Doc.current()) return;
    const def = Doc.def(), vk = Doc.variantName();
    try {
      sheet = ElementSheet.build(Doc.variant(), {
        element: def.id, variantKey: vk,
        format: opts.format, orientation: opts.orientation,
        scale: opts.scale === 'auto' ? 'auto' : Number(opts.scale),
      });
      $('sheetView').innerHTML = ElementSheet.toSVG(sheet);
      const p = sheet.paper;
      $('sheetInfo').textContent = `${p.format} ${p.orientation === 'portrait' ? 'книжный' : 'альбомный'}, ${sheet.scaleText}`;
    } catch (e) {
      sheet = null;
      $('sheetView').textContent = 'Чертёж не построен: ' + e.message;
      $('sheetInfo').textContent = '';
    }
  }

  const baseName = () => `${Doc.def().id}-${Doc.variantName()}`;

  function downloadBlob(blob, name){
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  function save(kind){
    if (!sheet) return;
    const svg = ElementSheet.toSVG(sheet);
    if (kind === 'svg') return downloadBlob(new Blob([svg], { type: 'image/svg+xml' }), baseName() + '.svg');
    if (kind === 'dxf') return downloadBlob(new Blob([ElementSheet.toDXF(sheet)], { type: 'application/dxf' }), baseName() + '.dxf');
    // PNG at 300 dpi
    const px = 300 / 25.4, w = Math.round(sheet.paper.w * px), h = Math.round(sheet.paper.h * px);
    const img = new Image();
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      c.getContext('2d').drawImage(img, 0, 0, w, h);
      URL.revokeObjectURL(url);
      c.toBlob(b => downloadBlob(b, baseName() + '.png'), 'image/png');
    };
    img.src = url;
  }

  // Prints just the sheet: a print-only copy of it, and an @page rule with
  // the sheet's own size and no margins (choose «Сохранить как PDF» in the
  // print dialog for a PDF).
  function print(){
    if (!sheet) return;
    const { w, h } = sheet.paper;
    let box = $('printSheet');
    if (!box) { box = document.createElement('div'); box.id = 'printSheet'; document.body.appendChild(box); }
    box.innerHTML = ElementSheet.toSVG(sheet);
    let st = $('printPageStyle');
    if (!st) { st = document.createElement('style'); st.id = 'printPageStyle'; document.head.appendChild(st); }
    st.textContent = `@page { size: ${w}mm ${h}mm; margin: 0; }`;
    const title = document.title;
    document.title = baseName();   // the default PDF file name
    window.print();
    document.title = title;
  }

  return { init, show, render };
})();
