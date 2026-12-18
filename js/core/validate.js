// ============================================================================
// Validate — automatic checks of a layout, on the very contours the preview
// draws (Drawing.build) and the G-code is cut from. Nothing here changes the
// drawing: the editor shows only the number of problems in a corner of the
// preview, the full list is for tools and agents (tools/check-project.js,
// UI.validate() in the page).
//
//   Validate.run(p, opts) -> [{ level, code, message, sources, at }]
//     p      — resolved params (UI.readParams())
//     opts   — { frameArticle, gcode: true to add the G-code warnings }
//     level  — 'error' (will come out wrong) or 'warning' (worth a look)
//     sources— [{ key, index? }]: the list rows / form parts involved, the
//              same tags the contours carry (see Elements)
//     at     — { x, y } in mm (from the left / front edge): where to look
//
//   Validate.describe(p) -> one line of facts per drawn element (position,
//     size, distances to the edges), for reading a layout as text.
//
// Every check is tuned on the real order projects to stay silent on them
// (see README, "Проверка макетов"): a check that cries wolf is worse than
// none. Needs ClipperLib (the browser page has it).
// ============================================================================
const Validate = (() => {
  // ---------- names ----------
  const NAMES = {
    tabletop: 'Столешница', shape: 'Форма столешницы', underframe: 'Подстолье',
    topNotches: 'Вырез для проводов', pults: 'Пульт', chargers: 'Беспроводная зарядка',
    outletBlocks: 'Блок розеток', phoneStands: 'Паз под телефон', trays: 'Лоток',
    pullouts: 'Выдвижная подставка', usbChargers: 'Торцевая USB-зарядка', usbHubs: 'USB-хаб',
    cablePockets: 'Кабельная выемка', pcHolders: 'Подвес для ПК', lights: 'Подсветка',
    lightPsus: 'Блок питания подсветки', lightButtons: 'Кнопка подсветки',
    throughCutouts: 'Сквозной вырез',
  };
  function nameOf(source){
    if (!source) return '?';
    let name = NAMES[source.key];
    if (!name) {
      const def = Elements.allDefs().find(d => d.paramsKey === source.key);
      name = (def && def.ui && def.ui.label) || source.key;
    }
    return source.index != null ? `${name} №${source.index + 1}` : name;
  }
  const sourceId = (s) => s ? (s.index != null ? `${s.key}:${s.index}` : s.key) : '';

  // ---------- polygon helpers (ClipperLib, 0.01 mm grid) ----------
  const SCALE = 100;
  const toPath = (contour) => Geo.tessellateContour(contour, 48, true)
    .map(q => ({ X: Math.round(q.x * SCALE), Y: Math.round(q.y * SCALE) }));
  const areaOf = (paths) => paths.reduce((s, path) => s + ClipperLib.Clipper.Area(path), 0) / (SCALE * SCALE);
  function boolOp(type, subject, clip){
    if (!subject.length || (!clip.length && type !== ClipperLib.ClipType.ctUnion)) {
      return type === ClipperLib.ClipType.ctDifference || type === ClipperLib.ClipType.ctUnion ? subject : [];
    }
    const c = new ClipperLib.Clipper();
    c.AddPaths(subject, ClipperLib.PolyType.ptSubject, true);
    if (clip.length) c.AddPaths(clip, ClipperLib.PolyType.ptClip, true);
    const out = [];
    c.Execute(type, out, ClipperLib.PolyFillType.pftNonZero, ClipperLib.PolyFillType.pftNonZero);
    return out;
  }
  const union = (paths) => boolOp(ClipperLib.ClipType.ctUnion, paths, []);
  const intersect = (a, b) => boolOp(ClipperLib.ClipType.ctIntersection, a, b);
  const subtract = (a, b) => boolOp(ClipperLib.ClipType.ctDifference, a, b);
  function offset(paths, mm){
    if (!paths.length) return [];
    const co = new ClipperLib.ClipperOffset();
    co.AddPaths(paths, ClipperLib.JoinType.jtRound, ClipperLib.EndType.etClosedPolygon);
    const out = [];
    co.Execute(out, mm * SCALE);
    return out;
  }
  function centerOf(paths){
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const path of paths) for (const q of path) {
      minX = Math.min(minX, q.X); maxX = Math.max(maxX, q.X);
      minY = Math.min(minY, q.Y); maxY = Math.max(maxY, q.Y);
    }
    return { x: Math.round((minX + maxX) / 2 / SCALE), y: Math.round((minY + maxY) / 2 / SCALE) };
  }
  function boundsOf(contours){
    const b = Shapes.partsBounds(contours.map(c => ({ verts: c })));
    return b && { minX: b.minX, minY: b.minY, maxX: b.maxX, maxY: b.maxY };
  }

  // ---------- what a layer does to the board ----------
  // { side: 'top'|'bottom', depth (mm from that face), through } for a
  // milled layer, null for a drawn-only one (outline, bought parts,
  // dimensions, CNC duplicates). A layer without machining data yet (the
  // 4usb hub's pocket) counts as a bottom pocket of unknown depth.
  // (a channel's dip under a groove counts with its channel: the depth is
  // the entry's own, see the dip check below)
  const CHANNEL_LAYERS = new Set(['CABLE_CHANNEL_4', 'CABLE_CHANNEL_5_5', 'CABLE_CHANNEL_DIP', 'CABLE_CHANNEL_CONNECTOR']);
  function cutOf(layer, thickness){
    const def = Layers.get(layer);
    if (!def || def.cnc || layer === 'OUTLINE' || layer === 'DIMENSIONS') return null;
    if (def.machining && def.machining.millType === 'dip') return null;
    if (!def.machining) return /POCKET$/.test(layer) ? { side: 'bottom', depth: null, through: false } : null;
    const m = def.machining;
    const depth = depthOf(m, thickness);
    return { side: m.side || 'bottom', depth, through: depth >= thickness - 1e-6 };
  }
  function depthOf(m, thickness){
    return typeof GCodeProfile !== 'undefined'
      ? GCodeProfile.resolveDepth(m, thickness).cutDepthMM
      : (m.depthAnchor === 'center' ? thickness / 2 + m.depth : m.depthAnchor === 'top' && m.side === 'bottom' ? thickness - m.depth : m.depth);
  }
  // A CNC-only pocket deepens what is drawn over it (the USB-C hub's pocket
  // is drawn whole at 15.5, its middle is cut to 19): its depth counts, its
  // area is already in the drawn one.
  function cncPocketDepth(layer, thickness){
    const def = Layers.get(layer), m = def && def.cnc && def.machining;
    if (!m || m.millType !== 'pocket' || m.side === 'top' || typeof m.depth !== 'number') return null;
    const depth = depthOf(m, thickness);
    return depth < thickness - 1e-6 ? depth : null;
  }

  // ---------- the drawing, grouped by what drew it ----------
  // `forCnc`: with the CNC-only layers (only their depth is used, see millOf).
  /** @param {Params} p */
  function groupsOf(p, forCnc = false){
    const groups = new Map();
    for (const e of Drawing.build(p, forCnc)) {
      if (!e.source) continue;
      const id = sourceId(e.source);
      if (!groups.has(id)) groups.set(id, { id, source: e.source, entries: [] });
      groups.get(id).entries.push(e);
    }
    return groups;
  }
  // Milled area of one group, per side, as one union each (channels apart).
  function millOf(group, thickness, { channels = false } = {}){
    const top = [], bottom = [];
    let topDepth = 0, bottomDepth = 0, unknownDepth = false;
    for (const e of group.entries) {
      if (CHANNEL_LAYERS.has(e.layer) !== channels) continue;
      const cncDepth = channels ? null : cncPocketDepth(e.layer, thickness);
      if (cncDepth != null) bottomDepth = Math.max(bottomDepth, cncDepth);
      const cut = cutOf(e.layer, thickness);
      if (!cut) continue;
      const path = toPath(e.contour);
      if (cut.through) { top.push(path); bottom.push(path); continue; }
      if (cut.side === 'top') { top.push(path); topDepth = Math.max(topDepth, cut.depth); }
      else { bottom.push(path); if (cut.depth == null) unknownDepth = true; else bottomDepth = Math.max(bottomDepth, cut.depth); }
    }
    return { top: union(top), bottom: union(bottom), topDepth, bottomDepth, unknownDepth };
  }

  // ---------- checks ----------
  // Smallest area that counts as a real overlap / overhang (mm²): below it
  // it is touching, arc tessellation or rounding.
  const MIN_AREA = 4;
  // Wall left between a top and a bottom pocket of two different elements
  // over each other (mm). The wireless charger's own pocket leaves 2.5 mm
  // under its engraving by design.
  const MIN_WALL = 2;
  // Room kept around the underframe's screw holes (mm): the screw head.
  const HOLE_CLEARANCE = 3;
  // Wood needed around a frame's screw by a trapezoid's slanted edge (mm).
  const SCREW_EDGE = 10;
  // Element pairs whose overlap is normal: two cable pockets at one spot
  // (one per channel), seen in real projects.
  const OVERLAP_OK = new Set(['cablePockets|cablePockets']);

  /** @param {Params} p @param {{ frameArticle?: string, gcode?: boolean, changes?: any }} [opts] @returns {Issue[]} */
  function run(p, opts = {}){
    /** @type {Issue[]} */
    const issues = [];
    const add = (level, code, message, sources = [], at = null) => issues.push({ level, code, message, sources, at });

    if (!(p.W > 0) || !(p.H > 0)) {
      add('error', 'size', 'Не задан размер столешницы.', [{ key: 'tabletop' }]);
      return issues;
    }
    if (p.tabletopShape === 'corner' && !tabletopCornerCut(p)) {
      add('error', 'cornerCut', `Угловой вырез не помещается в столешницу ${p.W}×${p.H} и не нарисован.`, [{ key: 'shape' }]);
    }
    const trap = tabletopTrapCut(p);
    if (p.tabletopShape === 'trapezoid' && !trap) {
      add('error', 'trapCut', `Скосы трапеции не помещаются в столешницу ${p.W}×${p.H} и не нарисованы.`, [{ key: 'shape' }]);
    }
    // A wire cutout opens onto the straight back edge: over a slanted cut
    // it would be drawn (and milled) broken.
    if (trap) (p.topNotches || []).forEach((n, index) => {
      if (n.type === 'none' || !(n.width > 0)) return;
      if (Math.abs(n.offset || 0) + n.width / 2 <= p.W / 2 - trap.w) return;
      const source = { key: 'topNotches', index };
      add('error', 'notchOnSlant', `${nameOf(source)} заходит на скос трапеции.`, [source], { x: Math.round(p.W / 2 + (n.offset || 0)), y: p.H });
    });
    // Ergo notch shifted so far that its wide side runs off the front edge.
    if (p.notchOn && !tabletopCornerCut(p) && p.notchShift) {
      const over = Math.round(Math.abs(p.notchShift) + p.notchBottom / 2 - p.W / 2);
      if (over > 0) add('error', 'notchShift', `Эрго-вырез выходит за ${p.notchShift > 0 ? 'правый' : 'левый'} край столешницы на ${over} мм. Уменьшите смещение выреза.`, [{ key: 'shape' }]);
    }
    const underframe = Elements.all().find(e => e.id === 'underframe');
    const width = underframe && underframe.checkWidth(p);
    if (width && width.message) add('error', 'frameWidth', width.message, [{ key: 'underframe' }]);

    // Shifted sideways past the tabletop's edge.
    if (p.underframeShift) {
      const over = -Math.min(underframeSideInset(p, 'left'), underframeSideInset(p, 'right'));
      if (over > 0) add('error', 'frameShift', `Подстолье выступает за ${p.underframeShift > 0 ? 'правый' : 'левый'} край столешницы на ${over} мм. Уменьшите смещение по X или увеличьте отступ.`, [{ key: 'underframe' }]);
    }

    const article = String(opts.frameArticle || '').trim();
    if (article && p.underframeType && typeof ConfiguratorImport !== 'undefined' && ConfiguratorImport.underframeForArticle) {
      const expected = ConfiguratorImport.underframeForArticle(article);
      if (expected && expected !== p.underframeType) {
        add('warning', 'frameArticle', `Артикул подстолья в заказе ${article} — это «${expected}», а на чертеже «${p.underframeType === 'none' ? 'нет подстолья' : p.underframeType}».`, [{ key: 'underframe' }]);
      }
    }

    // opts.changes: { at, list } — what the app draws differently than when
    // the project was saved (js/core/drawing-stamp.js).
    if (opts.changes) {
      const day = new Date(opts.changes.at), known = !isNaN(day.getTime());
      const since = known ? `с ${day.toLocaleDateString('ru-RU')}` : 'с прошлого сохранения';
      for (const c of opts.changes.list) {
        add('warning', 'changed', `${nameOf(c.source)}${c.channel ? ', кабель-канал' : ''}: чертёж изменился ${since} — ${c.text}. Сверьте, если стол уже изготовлен.`, [c.source]);
      }
    }

    const T = p.thickness || 30;
    const groups = groupsOf(p, true);
    const outline = union((groups.get('tabletop') || { entries: [] }).entries
      .filter(e => e.layer === 'OUTLINE').map(e => toPath(e.contour)));
    const elements = [...groups.values()].filter(g => !['tabletop', 'underframe', 'shape'].includes(g.source.key));
    // The material a trapezoid's slanted cuts remove.
    const slants = trap ? union([
      [[0, p.H - trap.d], [trap.w, p.H], [0, p.H]], [[p.W, p.H - trap.d], [p.W, p.H], [p.W - trap.w, p.H]],
    ].map(tri => toPath(tri.map(([x, y]) => ({ x, y, bulge: 0 }))))) : [];
    const mills = new Map(elements.map(g => [g.id, millOf(g, T)]));

    // 1. Milling outside the tabletop: an element cut (partly) into air.
    // Edge parts (end USB chargers, hubs, ...) open onto the edge by design:
    // a few mm over it is how they are drawn, so only a real share counts.
    for (const g of elements) {
      const m = mills.get(g.id);
      const all = union([...m.top, ...m.bottom]);
      const total = areaOf(all);
      if (total < MIN_AREA) continue;
      const out = subtract(all, outline);
      const outside = areaOf(out);
      // Nothing opens onto a trapezoid's slanted edge by design: any cut
      // through it counts.
      const onSlant = trap && areaOf(intersect(out, slants)) >= MIN_AREA;
      if (outside < MIN_AREA || (outside / total < 0.2 && !onSlant)) continue;
      const share = Math.round(outside / total * 100);
      add(share > 80 ? 'error' : 'warning', 'outside', `${nameOf(g.source)}: ${Math.max(share, 1)}% фрезеровки за краем столешницы.`, [g.source], centerOf(out));
    }

    // 2. Two elements milled into the same place on the same side.
    for (let i = 0; i < elements.length; i++) {
      for (let j = i + 1; j < elements.length; j++) {
        const a = elements[i], b = elements[j];
        const ma = mills.get(a.id), mb = mills.get(b.id);
        if (!OVERLAP_OK.has(`${a.source.key}|${b.source.key}`)) for (const side of ['top', 'bottom']) {
          const both = intersect(ma[side], mb[side]);
          if (areaOf(both) < MIN_AREA) continue;
          add('warning', 'overlap', `${nameOf(a.source)} и ${nameOf(b.source)} фрезеруются в одном месте (${side === 'top' ? 'сверху' : 'снизу'}).`, [a.source, b.source], centerOf(both));
        }
        // 3. A top pocket over a bottom pocket: the wall between them.
        for (const [x, y, mx, my] of [[a, b, ma, mb], [b, a, mb, ma]]) {
          if (!mx.top.length || !my.bottom.length || my.unknownDepth) continue;
          const both = intersect(mx.top, my.bottom);
          if (areaOf(both) < MIN_AREA) continue;
          const wall = Math.round((T - mx.topDepth - my.bottomDepth) * 10) / 10;
          if (wall >= MIN_WALL) continue;
          add('error', 'wall', wall <= 0
            ? `${nameOf(x.source)} (сверху) и ${nameOf(y.source)} (снизу) прорежут столешницу насквозь.`
            : `Между ${nameOf(x.source)} (сверху) и ${nameOf(y.source)} (снизу) остаётся ${wall} мм.`, [x.source, y.source], centerOf(both));
        }
      }
    }

    // 3b. A top pocket over a cable channel's dip under a groove (the dip
    // goes deeper than the channel itself).
    for (const g of elements) for (const e of g.entries) {
      if (!e.dip) continue;
      const dip = [toPath(e.contour)];
      for (const o of elements) {
        const mo = mills.get(o.id);
        if (!mo.top.length) continue;
        const both = intersect(mo.top, dip);
        if (areaOf(both) < MIN_AREA) continue;
        const wall = Math.round((T - mo.topDepth - e.dip.depth) * 10) / 10;
        if (wall >= MIN_WALL) continue;
        add('error', 'wall', wall <= 0
          ? `${nameOf(o.source)} (сверху) и углубление кабель-канала (${nameOf(g.source)}) под пазом прорежут столешницу насквозь.`
          : `Между ${nameOf(o.source)} (сверху) и углублением кабель-канала (${nameOf(g.source)}) под пазом остаётся ${wall} мм.`, [o.source, g.source], centerOf(both));
      }
    }

    // 4. Elements over the underframe's screw holes (the plates and beams
    // screwed to the tabletop). Being over a beam alone is common and fine
    // (a wireless charger above the crossbar), a hole covered is not.
    const frame = groups.get('underframe');
    // On a trapezoid the frame's plates may reach under the slanted cuts:
    // a screw there has no tabletop to go into, or sits at its very edge.
    if (frame && trap) {
      const holes = offset(frame.entries.filter(e => e.layer === 'HOLE_A').map(e => toPath(e.contour)), SCREW_EDGE);
      const off = subtract(holes, outline);
      if (areaOf(off) >= 1) add('error', 'frameOffTop', `Винты подстолья выходят за скос столешницы или ближе ${SCREW_EDGE} мм к нему: сдвиньте подстолье вперёд, увеличьте его отступ или уменьшите скос.`, [{ key: 'underframe' }], centerOf(off.slice(0, 1)));
    }
    if (frame) {
      const holes = offset(frame.entries.filter(e => e.layer === 'HOLE_A').map(e => toPath(e.contour)), HOLE_CLEARANCE);
      for (const g of elements) {
        const body = g.entries.filter(e => e.layer === 'PHYSICAL' || (cutOf(e.layer, T) || {}).side === 'bottom')
          .filter(e => !CHANNEL_LAYERS.has(e.layer)).map(e => toPath(e.contour));
        const hit = intersect(union(body), holes);
        if (areaOf(hit) < 1) continue;
        add('warning', 'frameHole', `${nameOf(g.source)} закрывает отверстие крепления подстолья.`, [g.source, { key: 'underframe' }], centerOf(hit));
      }
    }

    // 5. Cable channels asked for but not routed (no way around the rest).
    const channels = Elements.all().find(e => e.id === 'cableChannels');
    if (channels && channels.requests) {
      // channels drawn per element (an element may ask for several: cableNodes)
      const drawn = new Map([...groups.values()].map(g => [g.id,
        g.entries.filter(e => e.layer === 'CABLE_CHANNEL_4' || e.layer === 'CABLE_CHANNEL_5_5').length]));
      for (const r of channels.requests(p)) {
        const id = sourceId(r.owner);
        if (drawn.get(id) > 0) { drawn.set(id, drawn.get(id) - 1); continue; }
        add('error', 'channel', `${nameOf(r.owner)}: кабель-канал не проложен — не нашлось пути до цели.`, [r.owner],
          { x: Math.round(r.source.x), y: Math.round(r.source.y) });
      }
    }

    // 6. What the G-code export itself warns about (a cutter that doesn't
    // fit, a cut off the stock): slower, so only on request.
    if (opts.gcode && typeof ExportGCode !== 'undefined') {
      try {
        const { programs, warnings } = ExportGCode.buildPrograms(Drawing.build(p, true), p, '');
        const report = typeof GCodePreview !== 'undefined' ? GCodePreview.analyze(programs, p, warnings) : { warnings };
        for (const w of report.warnings) add('error', 'gcode', 'G-code: ' + w);
      } catch (err) {
        add('error', 'gcode', 'G-code не строится: ' + err.message);
      }
    }
    return issues;
  }

  // ---------- layout as text ----------
  const r1 = (v) => Math.round(v * 10) / 10;
  /** @param {Params} p @returns {string[]} */
  function describe(p){
    const lines = [`Столешница ${p.W}×${p.H}×${p.thickness}, форма ${p.tabletopShape}, подстолье ${p.underframeType}` +
      (p.underframeType !== 'none' ? ` (отступ ${p.underframeInsetH}, смещение X ${p.underframeShift || 0}, Y ${p.underframeInsetV})` : '')];
    for (const g of groupsOf(p).values()) {
      if (g.source.key === 'tabletop') continue;
      const b = boundsOf(g.entries.filter(e => e.layer !== 'PHYSICAL_BELOW').map(e => e.contour)) || boundsOf(g.entries.map(e => e.contour));
      if (!b) continue;
      const inst = g.source.index != null && (p[g.source.key] || [])[g.source.index];
      const type = inst && inst.type ? ` [${inst.type}]` : '';
      const center = inst && inst.anchor ? Elements.resolveInset(inst.anchor, inst.insetX, inst.insetY, { minX: 0, minY: 0, maxX: p.W, maxY: p.H }) : null;
      const layers = [...new Set(g.entries.map(e => e.layer))].join(',');
      lines.push(`${nameOf(g.source)}${type}: ` +
        (center ? `точка (${r1(center.x)}, ${r1(center.y)}), ` : '') +
        `габарит x ${r1(b.minX)}…${r1(b.maxX)}, y ${r1(b.minY)}…${r1(b.maxY)}; ` +
        `до краёв: слева ${r1(b.minX)}, справа ${r1(p.W - b.maxX)}, спереди ${r1(b.minY)}, сзади ${r1(p.H - b.maxY)}; слои ${layers}`);
    }
    return lines;
  }

  return { run, describe, nameOf, NAMES };
})();
