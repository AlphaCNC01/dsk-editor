// ============================================================================
// UI app: render loop — the fixed (non-list) form inputs, readParams
// (collects the full params object, including every element manager's
// resolved instances), render (rebuilds geometry and repaints the SVG
// preview), and the DXF/SVG/PNG export actions. See app-project.js for
// save/load and the final event-wiring + first render() call.
// ============================================================================

(function(){
  const el = UI.el;

  // ---------- Fixed (non-list) inputs ----------
  const inputs = {
    orderNumber: el('orderNumber'),
    rectW: el('rectW'), rectH: el('rectH'), rectThickness: el('rectThickness'),
    rTop: el('rTop'), rBottom: el('rBottom'), rNotch: el('rNotch'),
    tabletopShape: el('tabletopShape'),
    notchH: el('notchH'), notchBottom: el('notchBottom'), notchTop: el('notchTop'), notchShift: el('notchShift'),
    cornerSide: el('cornerSide'), cornerW: el('cornerW'), cornerD: el('cornerD'),
    trapW: el('trapW'), trapD: el('trapD'), trapR: el('trapR'), trapNotchOn: el('trapNotchOn'),
    underframeType: el('underframeType'),
    underframeInsetH: el('underframeInsetH'), underframeInsetV: el('underframeInsetV'),
    underframeShift: el('underframeShift'),
    cornerFrameLayout: el('cornerFrameLayout'),
    cornerFrameInsetFront: el('cornerFrameInsetFront'), cornerFrameShift: el('cornerFrameShift'),
    dimensionsOn: el('dimensionsOn'),
    woodTint: el('woodTint'), // order data only: saved with the project, not drawn
    gcodePreviewOn: el('gcodePreviewOn'),
  };
  const gcodeInfo = el('gcodeInfo');
  const notchFieldsWrap = el('notchFields');
  const cornerFieldsWrap = el('cornerFields');
  const trapFieldsWrap = el('trapFields');
  const rNotchField = el('rNotchField');
  const shapeInfo = el('shapeInfo');
  const underframeFieldsWrap = el('underframeFields');
  const underframeShiftField = el('underframeShiftField');
  const cornerFrameFieldsWrap = el('cornerFrameFields');
  const thicknessBadge = el('thicknessBadge');
  const svg = el('stage');

  // Sanitizes the order number into a filesystem-safe filename — the
  // order number itself can contain characters a filename can't
  // (slashes, quotes, etc), so this only affects what gets written to
  // disk, not what's shown/edited in the field.
  function sanitizeFilename(raw){
    const cleaned = (raw || '').trim().replace(/[\\/:*?"<>|]+/g, '_');
    return cleaned || 'panel';
  }

  // The ergo notch: the 'ergo' shape, or a trapezoid that has it ticked.
  function ergoNotchOn(){
    const shape = inputs.tabletopShape.value;
    return shape === 'ergo' || (shape === 'trapezoid' && inputs.trapNotchOn.checked);
  }

  // The chosen underframe is a corner one (its own fields place it).
  function isCornerFrame(){
    const data = Elements.def('underframe').variants[inputs.underframeType.value];
    return !!(data && data.corner);
  }

  function readParams(){
    const underframeInsetH = parseFloat(inputs.underframeInsetH.value) || 0;

    // Collect the plain (non-element) params first — everything an
    // instance's own dynamic defaults (e.g. underframe-relative insets)
    // might need to read.
    const p = {
      W: parseFloat(inputs.rectW.value) || 0,
      H: parseFloat(inputs.rectH.value) || 0,
      thickness: parseFloat(inputs.rectThickness.value) || 0,
      rTop: parseFloat(inputs.rTop.value) || 0,
      rBottom: parseFloat(inputs.rBottom.value) || 0,
      rNotch: parseFloat(inputs.rNotch.value) || 0,
      tabletopShape: inputs.tabletopShape.value,
      notchOn: ergoNotchOn(),
      notchH: parseFloat(inputs.notchH.value) || 0,
      notchBottom: parseFloat(inputs.notchBottom.value) || 0,
      notchTop: parseFloat(inputs.notchTop.value) || 0,
      // The notch's centre to the right of the tabletop's (negative: left).
      notchShift: ergoNotchOn() ? parseFloat(inputs.notchShift.value) || 0 : 0,
      underframeType: inputs.underframeType.value,
      underframeInsetH: underframeInsetH,
      underframeInsetV: parseFloat(inputs.underframeInsetV.value) || 0,
      // To the right; a corner frame or none has no such shift.
      underframeShift: inputs.underframeType.value === 'none' || isCornerFrame() ? 0 : parseFloat(inputs.underframeShift.value) || 0,
      cornerFrameLayout: inputs.cornerFrameLayout.value,
      cornerFrameInsetFront: parseFloat(inputs.cornerFrameInsetFront.value) || 0,
      cornerFrameShift: parseFloat(inputs.cornerFrameShift.value) || 0,
      dimensionsOn: inputs.dimensionsOn.checked,
    };
    // Corner tabletop: { side, w, d } — the rectangle cut out of the front
    // edge (see tabletopCornerCut in js/elements/logic/tabletop.js, which
    // also drops one that doesn't fit). Same field the deskos.ru
    // configurator's own export carries.
    p.cornerCut = p.tabletopShape === 'corner' ? {
      side: inputs.cornerSide.value === 'left' ? 'left' : 'right',
      w: parseFloat(inputs.cornerW.value) || 0,
      d: parseFloat(inputs.cornerD.value) || 0,
    } : null;
    // Trapezoid: the slanted cuts at the back corners (tabletopTrapCut).
    p.trapCut = p.tabletopShape === 'trapezoid' ? {
      w: parseFloat(inputs.trapW.value) || 0,
      d: parseFloat(inputs.trapD.value) || 0,
      r: parseFloat(inputs.trapR.value) || 0,
    } : null;

    // Now that `p` has every plain param, resolve each element's own
    // instances against it — this is what turns a function-valued
    // default (e.g. "220mm past the underframe's own edge") into a
    // concrete number, ready for the geometry code to consume directly.
    for (const { key, mgr } of UI.ELEMENT_MANAGERS) p[key] = mgr.resolveItems(p);

    return p;
  }

  // Mirrors the order number into the browser tab's title, but only when
  // it actually differs from the default ('DSK' — the value the empty
  // form ships with). A plain 'DSK' (or a blank field) leaves the title
  // at its default 'DSK Editor', so the usual case doesn't clutter the
  // tab bar; a real project number makes the tab identifiable at a
  // glance when several editor tabs are open. Wired into render() so it
  // updates on every path that can change the field: typing, loading a
  // project file / history entry / share link, restoring the session
  // draft, and reset (a full reload back to the default title).
  const DEFAULT_ORDER_NUMBER = 'DSK';
  const DEFAULT_DOC_TITLE = 'DSK Editor';
  function updateDocTitle(){
    const order = (inputs.orderNumber.value || '').trim();
    document.title = (order && order !== DEFAULT_ORDER_NUMBER)
      ? `${order} · ${DEFAULT_DOC_TITLE}`
      : DEFAULT_DOC_TITLE;
  }

  // Mirrors the tabletop's thickness into a small badge pinned to the
  // preview pane's top-right corner — the on-screen counterpart of the
  // "Толщина: N мм" caption ExportPNG bakes into exported PNGs (see
  // js/export/png.js drawCaption), adapted for the preview: same wording,
  // but a compact screen-space chip (see #thicknessBadge in styles.css)
  // instead of canvas pixels, so it stays legible at any zoom level and
  // for any panel size. Hidden when no thickness is selected. Wired into
  // render(), so it updates on every path that can change the value:
  // picking from the dropdown, loading a project/history/share link, and
  // restoring the session draft. Preview-only — never touches geometry
  // or any export path.
  function updateThicknessBadge(thickness){
    if (!thickness){
      thicknessBadge.hidden = true;
      return;
    }
    thicknessBadge.textContent = `Толщина: ${thickness} мм`;
    thicknessBadge.hidden = false;
  }

  // Under the underframe's inset fields: the frame width this tabletop
  // and inset need (between the legs' outer edges), the frame's range
  // when known, and a red warning when the width is outside it (see
  // checkWidth in js/elements/logic/underframe.js). Preview only.
  const underframeWidthInfo = el('underframeWidthInfo');
  const underframeLogic = Elements.all().find(e => e.id === 'underframe');
  function updateUnderframeWidthInfo(p){
    const check = underframeLogic && p.W > 0 ? underframeLogic.checkWidth(p) : null;
    underframeWidthInfo.hidden = !check;
    if (!check) return;
    if (check.arms) {
      const r = check.ranges.length ? ` (раздвигаются ${check.ranges.map(x => `${x[0]}–${x[1]}`).join(' и ')} мм)` : '';
      underframeWidthInfo.textContent = `Лучи рамы: вдоль задней кромки ${check.arms.back} мм, боковой ${check.arms.side} мм${r}`;
    } else {
    const range = check.min !== null || check.max !== null
      ? ` (раздвигается ${check.min ?? '?'}–${check.max ?? '?'} мм)`
      : ' (пределы раздвижки не заданы)';
    underframeWidthInfo.textContent = `Ширина рамы: ${check.width} мм${range}`;
    }
    underframeWidthInfo.classList.toggle('underframe-warning', !!check.message);
    if (check.message) {
      const warn = document.createElement('div');
      warn.textContent = '⚠ ' + check.message;
      underframeWidthInfo.appendChild(warn);
    }
  }

  // Under the shape fields: which radius goes where on a corner or
  // trapezoid tabletop, or why its cut isn't drawn.
  function updateShapeInfo(p){
    let text = '', bad = false;
    if (p.tabletopShape === 'corner') {
      bad = !tabletopCornerCut(p);
      text = !bad
        ? 'Внутренний угол — «Скругление углов выреза», остальные передние углы — «Скругление низ». Подстолье стоит по центру узкой части.'
        : `Вырез не помещается: ширина должна быть меньше ${p.W} мм, глубина — меньше ${p.H} мм.`;
    } else if (p.tabletopShape === 'trapezoid') {
      bad = !tabletopTrapCut(p);
      text = !bad
        ? `Скошены оба задних угла: ширина — вдоль задней кромки, глубина — вдоль боковой. Задняя кромка ${p.W - 2 * p.trapCut.w} мм. «Скругление верх» не используется.`
        : `Скосы не нарисованы: ширина должна быть больше 0 и меньше ${p.W / 2} мм, глубина — больше 0 и меньше ${p.H} мм.`;
    }
    shapeInfo.textContent = text;
    shapeInfo.hidden = !text;
    shapeInfo.classList.toggle('underframe-warning', bad);
  }

  // Called after every render with { p, entries } (entries: the drawn
  // contours, null when nothing could be drawn): the checks badge, the
  // selection highlight and the undo history hang on it. A failing hook
  // never breaks the preview.
  const renderHooks = [];
  function onRender(fn){ renderHooks.push(fn); }

  function render(){
    const result = renderDrawing();
    for (const fn of renderHooks) {
      try { fn(result); } catch (err) { console.error(err); }
    }
  }

  function renderDrawing(){
    updateDocTitle();

    // Show/hide the field groups that only make sense when their own
    // toggle is on (the shape's own fields, the underframe).
    const shape = inputs.tabletopShape.value;
    trapFieldsWrap.style.display = shape === 'trapezoid' ? '' : 'none';
    notchFieldsWrap.style.display = ergoNotchOn() ? '' : 'none';
    cornerFieldsWrap.style.display = shape === 'corner' ? '' : 'none';
    rNotchField.style.display = shape === 'corner' || ergoNotchOn() ? '' : 'none';
    underframeFieldsWrap.classList.toggle('disabled', inputs.underframeType.value === 'none');
    cornerFrameFieldsWrap.style.display = isCornerFrame() ? '' : 'none';
    underframeShiftField.style.display = isCornerFrame() ? 'none' : '';

    const p = readParams();
    updateThicknessBadge(p.thickness);
    updateUnderframeWidthInfo(p);
    updateShapeInfo(p);
    if (p.W <= 0 || p.H <= 0) return { p, entries: null };

    // Refresh every element's own placeholder numbers to match the
    // params just read (an element's default can depend on another
    // field, like the underframe's own inset).
    for (const { mgr } of UI.ELEMENT_MANAGERS) mgr.updatePlaceholders(p);

    // Build the tabletop's own geometry plus its dimension lines.
    const entries = Drawing.build(p);
    const dims = Dimensions.build(p, entries);
    const allEntries = [...entries, ...dims.entries];
    const svgMarkup = RenderSVG.build(allEntries, p.W, p.H, dims.texts);

    // Pad the viewBox out a little beyond the drawing's own bounds so
    // dimension lines/labels sitting outside the tabletop's own outline
    // (as most of them do) aren't clipped.
    const cosmeticPad = Math.max(p.W, p.H) * 0.08;
    const bounds = ExportSVG.computeBounds(allEntries, dims.texts, p.W, p.H);
    const minX = Math.min(bounds.minX, -cosmeticPad);
    const minY = Math.min(bounds.minY, -cosmeticPad);
    const maxX = Math.max(bounds.maxX, p.W + cosmeticPad);
    const maxY = Math.max(bounds.maxY, p.H + cosmeticPad);
    const vbX = minX, vbW = maxX - minX;
    const svgMinY = p.H - maxY, vbH = maxY - minY;
    svg.setAttribute('viewBox', `${vbX} ${svgMinY} ${vbW} ${vbH}`);
    svg.innerHTML = svgMarkup + gcodeOverlay(entries, p);
    return { p, entries };
  }

  // Optional G-code preview: toolpath overlay on the drawing plus a small
  // report (machining time per program, warnings) in #gcodeInfo. Off by
  // default; any failure here must never break the normal preview.
  function gcodeOverlay(entries, p){
    gcodeInfo.hidden = !inputs.gcodePreviewOn.checked;
    if (!inputs.gcodePreviewOn.checked) return '';
    gcodeInfo.textContent = '';
    try {
      const { programs, warnings } = ExportGCode.buildPrograms(Drawing.build(p, true), p, (inputs.orderNumber.value || '').trim());
      const report = GCodePreview.analyze(programs, p, warnings);
      const fmtMin = m => m < 1 ? '< 1 мин' : `≈ ${Math.round(m)} мин`;
      const addLine = (text, cls) => {
        const div = document.createElement('div');
        if (cls) div.className = cls;
        div.textContent = text;
        gcodeInfo.appendChild(div);
      };
      if (!report.programs.length) addLine('Нет обрабатываемых контуров.');
      for (const r of report.programs) addLine(`${r.filename}: ${fmtMin(r.minutes)}`);
      if (report.programs.length > 1) addLine(`Итого: ${fmtMin(report.totalMinutes)} (оценка)`);
      for (const w of report.warnings) addLine('⚠ ' + w, 'gcode-warning');
      return GCodePreview.overlaySvg(programs, p);
    } catch (err) {
      gcodeInfo.textContent = 'Не удалось построить траектории: ' + err.message;
      return '';
    }
  }

  // debouncedRender — same render(), just delayed by DEBOUNCE_MS after the
  // last call. Every keystroke in a number/text field fires 'input', and
  // render() rebuilds all geometry + re-serializes the whole SVG via
  // innerHTML on every call — fine for a single call, wasteful when 5+
  // keystrokes land within a few dozen milliseconds while someone's
  // actively typing (e.g. widening a field from "50" to "150"). This
  // collapses a fast burst of calls into just the last one. Only wired to
  // user-input-triggered paths (see below); the very first render() call
  // and the one after loading a saved project stay direct/instant, since
  // those aren't bursts and a delay there would just look like lag on
  // page load or after picking a file.
  const DEBOUNCE_MS = 120;
  let debounceTimer = null;
  function debouncedRender(){
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(render, DEBOUNCE_MS);
  }

  function exportDxf(){
    const p = readParams();
    if (p.W <= 0 || p.H <= 0) { alert('Укажите положительные ширину и высоту.'); return; }
    const entries = Drawing.build(p);
    const dims = Dimensions.build(p, entries);
    ExportDXF.downloadAs([...entries, ...dims.entries], sanitizeFilename(inputs.orderNumber.value), dims.texts);
  }

  function exportSvg(){
    const p = readParams();
    if (p.W <= 0 || p.H <= 0) { alert('Укажите положительные ширину и высоту.'); return; }
    const entries = Drawing.build(p);
    const dims = Dimensions.build(p, entries);
    ExportSVG.downloadAs([...entries, ...dims.entries], p.W, p.H, sanitizeFilename(inputs.orderNumber.value), dims.texts);
  }

  async function exportPng(){
    const p = readParams();
    if (p.W <= 0 || p.H <= 0) { alert('Укажите положительные ширину и высоту.'); return; }
    const entries = Drawing.build(p);
    const dims = Dimensions.build(p, entries);
    const mainBtn = el('exportMainBtn');
    const originalLabel = mainBtn.textContent;
    mainBtn.disabled = true;
    mainBtn.textContent = 'Рендеринг…';
    try {
      await ExportPNG.downloadAs([...entries, ...dims.entries], p.W, p.H, 'макет ' + sanitizeFilename(inputs.orderNumber.value), dims.texts, undefined, undefined, {
        orderNumber: (inputs.orderNumber.value || '').trim(),
        thickness: p.thickness,
      });
    } catch (err) {
      alert('Не удалось экспортировать PNG: ' + err.message);
    } finally {
      mainBtn.disabled = false;
      mainBtn.textContent = originalLabel;
    }
  }

  function exportGcode(){
    const p = readParams();
    if (p.W <= 0 || p.H <= 0) { alert('Укажите положительные ширину и высоту.'); return; }
    // Dimension lines carry no `machining` in layers.js, so ExportGCode
    // already skips them on its own; passed as just Drawing's own
    // entries here (no need to add dims.entries) for the same result.
    const entries = Drawing.build(p, true);
    ExportGCode.downloadAs(entries, p, (inputs.orderNumber.value || '').trim());
  }

  // The split-button's main action always exports PNG (the common case);
  // DXF/SVG/G-code live in the dropdown next to it, opened via the chevron.
  // EXPORT_FORMATS keys off data-format so both the main button and each
  // dropdown entry can share one dispatch function instead of three
  // separate listeners repeating the same lookup.
  const EXPORT_FORMATS = { dxf: exportDxf, svg: exportSvg, png: exportPng, gcode: exportGcode };

  function runExport(format){
    UI.closeExportMenu();
    const fn = EXPORT_FORMATS[format];
    if (fn) fn();
  }

  function openExportMenu(){
    el('exportMenu').classList.add('open');
    el('exportMenuToggle').setAttribute('aria-expanded', 'true');
  }
  function closeExportMenu(){
    el('exportMenu').classList.remove('open');
    el('exportMenuToggle').setAttribute('aria-expanded', 'false');
  }
  function toggleExportMenu(){
    if (el('exportMenu').classList.contains('open')) closeExportMenu();
    else openExportMenu();
  }

  Object.assign(UI, {
    inputs, sanitizeFilename, readParams, render, debouncedRender, onRender,
    runExport, openExportMenu, closeExportMenu, toggleExportMenu,
  });
})();
