// ============================================================================
// Export.GCode — Drawing -> a batch of .tap G-code files, one per (side,
// tool) combination, ready to download and run directly on the shop's CNC
// router.
//
// WHY ONE FILE PER (SIDE, TOOL):
// The router this app targets has no automatic tool changer, so a single
// program can only ever use one bit. Every layer's own `machining.side`
// (top/bottom — see js/core/layers.js) and a depth-based tool pick (see
// GCodeProfile.pickTool) partition the whole drawing into a handful of
// independent toolpath files; the operator loads one bit, runs its file(s)
// for the current side, then swaps to the next bit. Bits of one diameter
// share a program (the longest one cuts it all, see mergeSameDiameter).
// Named "<order>-{face|back}-<d>x<len>.tap", ASCII only — see
// buildFilename.
//
// WHY BOTTOM-SIDE GEOMETRY GETS MIRRORED HERE (NOT UPSTREAM):
// The editor always draws in one shared top-down design view, including
// geometry that's actually meant to be cut from the underside — that's
// deliberate (see layers.js's own comment: "most of this app's own
// geometry is drawn from the underside"), and it's what the DXF/SVG/PNG
// exports want too, since those are read by a human referencing a single
// consistent drawing. But the actual production step for the bottom side
// is: mill the top face first, then physically flip the panel over by
// hand (rotating around the panel's own vertical/Y axis, the same way you'd
// turn a page) before milling the bottom. That physical flip mirrors X.
// So a bottom-side layer's design-space contour needs an X-mirror right
// here, at G-code generation time, to match what the cutter will actually
// trace once the panel is really flipped on the table — nowhere else in
// the app needs this, since nowhere else models the physical flip.
//
// WHY VERTICAL-PANEL ORIENTATION IS HANDLED HERE TOO:
// Production normally mounts the panel vertically on the machine (rotated
// 90° counter-clockwise from this app's own design view) rather than flat
// the way it's drawn. That's a second, independent transform layered on
// top of the flip above (see ORIENTATIONS.vertical below) — hardcoded for
// now since every job today is milled vertically, but written as a single
// swappable transform so horizontal or other 90°-multiple mounts can be
// added later without touching the rest of this file.
//
// MODULE LAYOUT:
// This file is the facade of a small pipeline — gcode-profile.js (tool
// catalog, cutting data, depth resolution), the geometry modules
// gcode-geometry.js / gcode-machine.js / gcode-offset.js / gcode-arcs.js /
// gcode-toolpath.js (contours -> abstract moves) and gcode-post.js (moves ->
// controller text). All of them load before this file; see docs/gcode.md.
//
// TOOLPATH STRATEGY:
// Every milled layer becomes one or more closed toolpaths, radius-
// compensated per its `millType` (contour/outside/inside/pocket/raster —
// see layers.js), cut in successive depth passes (never plunging straight
// to full depth in one go). How each pass enters the material (plunge,
// zigzag ramp or spiral) comes from the layer's `machining.entry` — see
// entryPassMoves in gcode-toolpath.js.
// ============================================================================
const ExportGCode = (() => {
  const { TOOLS, pickTool, resolveDepth, feedFor, safeZ: profileSafeZ } = GCodeProfile;
  const { toMachineShape, toMachineDirection, toMachinePoint } = GCodeMachine;
  const { buildShapePaths } = GCodeOffset;
  const { toolpathMoves, ringGroupMoves, rasterPocketMoves, rampMoves, dipMoves } = GCodeToolpath;

  // --------------------------------------------------------------------
  // Top-level: entries -> grouped files
  // --------------------------------------------------------------------
  // Groups every milled drawing entry (see Drawing.build) by (side, tool),
  // resolves its machine-space, radius-compensated toolpath(s), and
  // returns one { filename, text } per group, ready to download.
  //
  // `entries` — the same { contour, layer, closed } list every other
  //             exporter already consumes (see Drawing.build / dxf.js).
  // `p`       — the full params object from readParams (needs W, thickness).
  // `orderNumber` — raw order-number string, sanitized into the filename.
  // Where a toolpath's first cutting move starts.
  function startOf(path){
    if (path.moves) return path.start;
    if (path.circle) return { x: path.circle.cx + path.radii[0], y: path.circle.cy };
    return path.pts[0];
  }

  // Machining order inside one file. Through-cuts go last: once the part
  // is cut free of the sheet the vacuum no longer holds it. Inside each
  // class, whole drawing entries (all rings of one pocket stay together,
  // in their own order) are visited nearest-first from where the tool
  // parked, to keep the rapid travel short.
  // A counterbore and the hole below it share a centre: cut them one after
  // the other, shallow first, and let the deeper one start from where the
  // shallow one left the tool (at the centre, already at its depth) instead
  // of lifting out and plunging in again. Only for blind circles whose
  // outer ring lies inside the shallower one's.
  function chainCoaxialCircles(ordered){
    const isBlindCircle = it => it.path.circle && it.targetZ > 1e-6;
    const same = (a, b) => Math.hypot(a.path.circle.cx - b.path.circle.cx, a.path.circle.cy - b.path.circle.cy) < 1e-6;
    const used = new Set(), out = [];
    ordered.forEach((it, i) => {
      if (used.has(i)) return;
      used.add(i);
      out.push(it);
      if (!isBlindCircle(it)) return;
      const rest = [];
      ordered.forEach((o, j) => { if (!used.has(j) && isBlindCircle(o) && same(it, o)) rest.push([o, j]); });
      rest.sort((a, b) => b[0].targetZ - a[0].targetZ);
      let prev = it;
      for (const [o, j] of rest){
        if (!(o.targetZ < prev.targetZ - 1e-6) || o.path.radii[0] > prev.path.radii[0] + 1e-6) continue;
        used.add(j);
        prev.link = Object.assign({}, prev.link, { keepDown: true });
        o.link = { continueZ: prev.targetZ };
        out.push(o);
        prev = o;
      }
    });
    return out;
  }

  function orderItems(items){
    const isThrough = it => it.targetZ <= 1e-6;
    const out = [];
    let pos = { x: 0, y: 0 };
    // Blind cuts first; then through cuts; each lowest `order` first (the
    // T-slot after the silhouette, a channel's ramp after the pocket it
    // starts in), each batch nearest-neighbour.
    const passes = [];
    for (const through of [false, true])
      [...new Set(items.filter(it => isThrough(it) === through).map(it => it.order || 0))].sort((a, b) => a - b)
        .forEach(order => passes.push({ through, order }));
    for (const { through, order } of passes){
      const byEntry = new Map();
      for (const it of items) if (isThrough(it) === through && (it.order || 0) === order) {
        if (!byEntry.has(it.entryIdx)) byEntry.set(it.entryIdx, []);
        byEntry.get(it.entryIdx).push(it);
      }
      const pending = [...byEntry.values()];
      while (pending.length){
        let bi = 0, bd = Infinity;
        pending.forEach((grp, i) => {
          const s = startOf(grp[0].path);
          const d = Math.hypot(s.x - pos.x, s.y - pos.y);
          if (d < bd - 1e-9) { bd = d; bi = i; }
        });
        const [grp] = pending.splice(bi, 1);
        out.push(...grp);
        pos = startOf(grp[grp.length - 1].path);
      }
    }
    return out;
  }

  // Builds the programs (one per side + tool) as abstract moves, plus any
  // warnings found on the way. buildFiles renders them to text; the editor
  // preview (gcode-preview.js) reads the same programs, so what it shows
  // is exactly what gets exported.
  /** @param {Entry[]} entries @param {Params} p @param {string} orderNumber */
  function buildPrograms(entries, p, orderNumber){
    const { W, H, thickness } = p;
    const safeZ = profileSafeZ(thickness);
    const warnings = [];
    const groups = new Map(); // key `${side}|${toolId}` -> { side, tool, items: [{path,targetZ,feed}] }

    for (const [entryIdx, entry] of entries.entries()){
      const layerId = entry.layer;
      const known = Layers.get(layerId);
      const machining = known && known.machining;
      // Reference-only layers (no `machining`, e.g. DIMENSIONS) and
      // explicitly depth:'none' layers aren't cut at all.
      if (!machining || machining.depth === 'none') continue;
      if (entry.closed === false) continue; // open reference lines only

      if (machining.millType === 'ramp' || machining.millType === 'dip') {
        const r = machining.millType === 'ramp' ? rampItem(entry, machining, p, safeZ) : dipItem(entry, machining, p, safeZ);
        if (!r) continue;
        if (r.warning) warnings.push(r.warning);
        const key = machining.side + '|' + r.tool.id;
        if (!groups.has(key)) groups.set(key, { side: machining.side, tool: r.tool, items: [] });
        groups.get(key).items.push({ path: r.path, targetZ: r.targetZ, feed: feedFor(r.tool, layerId), entryIdx, order: machining.order });
        continue;
      }

      const { cutDepthMM, targetZ } = resolveDepth(machining, thickness);
      if (cutDepthMM <= 1e-6) continue; // 0-depth reference contour, nothing to mill

      const tool = machining.tool ? TOOLS[machining.tool] : pickTool(cutDepthMM, thickness);
      if (cutDepthMM > tool.fluteLength + 1e-6) warnings.push(`Слой ${layerId}: глубина ${Geo.cleanRound(cutDepthMM, 2)} мм больше длины режущей части фрезы ф${tool.diameter}х${tool.fluteLength}`);
      const toolRadius = tool.diameter / 2;
      const millType = machining.millType || 'contour';

      const key = machining.side + '|' + tool.id;
      if (!groups.has(key)) groups.set(key, { side: machining.side, tool, items: [] });
      const group = groups.get(key);

      // A pocket deepening a shallower one (machining.startDepth): its
      // passes start from that one's floor, not from the face.
      const startZ = machining.startDepth != null
        ? resolveDepth(Object.assign({}, machining, { depth: machining.startDepth }), thickness).targetZ : undefined;
      const shape = toMachineShape(entry.contour, machining.side, W, H);
      const feed = feedFor(tool, layerId);
      if (millType === 'raster') {
        const dir = toMachineDirection(entry.entryDir || { x: 0, y: -1 }, machining.side, W, H);
        const r = rasterPocketMoves(shape.verts, dir, { thickness, targetZ, tool, safeZ, feed }, machining.stages || 2);
        if (!r || !r.moves) warnings.push(`Слой ${layerId}: растровая выборка не построена${r ? ': фреза не помещается' : ''}`);
        else group.items.push({ path: r, targetZ, feed, entryIdx, entry: machining.entry, order: machining.order });
        continue;
      }
      const toolpaths = buildShapePaths(shape, millType, toolRadius, tool.stepover, !!machining.startAtMinXY);
      if (toolpaths.length === 0 && millType !== 'contour') {
        warnings.push(`Слой ${layerId}: фреза ф${tool.diameter} не помещается в контур, обработка пропущена`);
      }
      for (const path of toolpaths) group.items.push({ path, targetZ, startZ, feed, entryIdx, entry: machining.entry, order: machining.order });
    }

    mergeSameDiameter(groups);
    const programs = [];
    for (const { side, tool, items } of groups.values()){
      const ordered = chainCoaxialCircles(orderItems(items));
      // Rings of one pocket (same entry, all carrying a generation) are cut
      // as one group, linked at depth without lifting where that is safe.
      /** @type {Move[]} */
      const moves = [];
      for (let i = 0; i < ordered.length; ){
        let j = i + 1;
        const it = ordered[i];
        const cut = { thickness, targetZ: it.targetZ, startZ: it.startZ, tool, safeZ, feed: it.feed, entry: it.entry };
        if (it.path.moves) { moves.push(...it.path.moves); i++; continue; }
        if (it.path.gen !== undefined) while (j < ordered.length && ordered[j].entryIdx === it.entryIdx && ordered[j].path.gen !== undefined) j++;
        if (j - i > 1) moves.push(...ringGroupMoves(ordered.slice(i, j).map(x => x.path), cut));
        else moves.push(...toolpathMoves(it.path, cut, it.link));
        i = j;
      }
      programs.push({ filename: buildFilename(orderNumber, side, tool), side, tool, safeZ, moves });
    }
    // Stable order: the face first (it is milled first, then the panel is
    // flipped), then by file name (the tool) — the files are independent,
    // this is only a predictable download order.
    programs.sort((a, b) => (a.side === 'top' ? 0 : 1) - (b.side === 'top' ? 0 : 1) || a.filename.localeCompare(b.filename));
    return { programs, warnings };
  }

  // A channel's sloped start (CABLE_CHANNEL_RAMP, see
  // js/elements/logic/cable-channels.js): its floor runs from the source
  // node's depth up to the channel's own. Null when there is nothing to
  // cut (the node isn't deeper than the channel).
  function rampItem(entry, machining, p, safeZ){
    const { W, H, thickness } = p;
    const { path, width, start, channelLayer } = entry.ramp;
    const side = machining.side;
    const startDepth = resolveDepth({ side, depth: start.depth, depthAnchor: start.depthAnchor }, thickness).cutDepthMM;
    const channel = (Layers.get(channelLayer) || {}).machining;
    const endDepth = channel ? resolveDepth(channel, thickness).cutDepthMM : 0;
    if (startDepth <= endDepth + 1e-6) return null;
    const tool = TOOLS[machining.tool] || pickTool(startDepth, thickness);
    const pts = path.map(q => toMachinePoint(q.x, q.y, side, W, H));
    const cut = { thickness, tool, safeZ, feed: feedFor(tool, entry.layer) };
    const moves = rampMoves(pts, { width, startDepth, endDepth, rampLength: start.rampLength }, cut);
    if (!moves) return { warning: `Слой ${entry.layer}: фреза ф${tool.diameter} шире канала ${width} мм, наклон не построен` };
    const warning = startDepth > tool.fluteLength + 1e-6
      ? `Слой ${entry.layer}: глубина ${Geo.cleanRound(startDepth, 2)} мм больше длины режущей части фрезы ф${tool.diameter}х${tool.fluteLength}` : null;
    return { path: { moves, start: moves[0] }, targetZ: Geo.cleanRound(thickness - startDepth, 3), tool, warning };
  }

  // A channel's dip under a groove it crosses (CABLE_CHANNEL_DIP, see
  // js/elements/logic/cable-channels.js): down from the channel's own
  // depth to the dip's and back up. Null when there is nothing to cut.
  function dipItem(entry, machining, p, safeZ){
    const { W, H, thickness } = p;
    const side = machining.side;
    const dip = entry.dip;
    const baseDepth = resolveDepth({ side, depth: dip.baseDepth, depthAnchor: 'bottom' }, thickness).cutDepthMM;
    const depth = resolveDepth({ side, depth: dip.depth, depthAnchor: 'bottom' }, thickness).cutDepthMM;
    if (depth <= baseDepth + 1e-6) return null;
    const tool = TOOLS[machining.tool] || pickTool(depth, thickness);
    const pts = dip.path.map(q => toMachinePoint(q.x, q.y, side, W, H));
    const cut = { thickness, tool, safeZ, feed: feedFor(tool, entry.layer) };
    const moves = dipMoves(pts, { width: dip.width, baseDepth, depth, flat: dip.flat }, cut);
    if (!moves) return { warning: `Слой ${entry.layer}: фреза ф${tool.diameter} шире канала ${dip.width} мм, углубление под пазом не построено` };
    const warning = depth > tool.fluteLength + 1e-6
      ? `Слой ${entry.layer}: глубина ${Geo.cleanRound(depth, 2)} мм больше длины режущей части фрезы ф${tool.diameter}х${tool.fluteLength}` : null;
    return { path: { moves, start: moves[0] }, targetZ: Geo.cleanRound(thickness - depth, 3), tool, warning };
  }

  // Bits of one diameter on one side make one program, on the longest of
  // them: it reaches everything the shorter one does, and the cutting data
  // (feed, speed, depth per pass) is the same, so the operator runs one file
  // instead of two (a 4x17 for the shallow work and a 4x22 for the USB-C
  // hub pocket). Feeds were taken per bit, so they carry over as they are.
  function mergeSameDiameter(groups){
    for (const [key, g] of [...groups.entries()]){
      let into = null;
      for (const o of groups.values())
        if (o !== g && o.side === g.side && o.tool.diameter === g.tool.diameter && o.tool.fluteLength > g.tool.fluteLength
          && (!into || o.tool.fluteLength > into.tool.fluteLength)) into = o;
      if (!into) continue;
      into.items.push(...g.items);
      groups.delete(key);
    }
  }

  /** @param {Entry[]} entries @param {Params} p @param {string} orderNumber @returns {{ filename: string, text: string }[]} */
  function buildFiles(entries, p, orderNumber){
    return buildPrograms(entries, p, orderNumber).programs.map(prog => ({
      filename: prog.filename,
      text: GCodePost.render({ rpm: prog.tool.rpm, safeZ: prog.safeZ, moves: prog.moves }),
    }));
  }

  // "<order>-{face|back}-<d>x<len>.tap": the shop's лиц/тыл in Latin, since
  // some machines refuse Cyrillic in file names (ASCII only, the order
  // number transliterated). side 'top' -> face, 'bottom' -> back — see layers.js for
  // what `side` means for a given layer.
  function buildFilename(orderNumber, side, tool){
    const sideLabel = side === 'top' ? 'face' : 'back';
    const order = asciiName((orderNumber || '').trim()) || 'panel';
    return `${order}-${sideLabel}-${tool.diameter}x${tool.fluteLength}.tap`;
  }
  const TRANSLIT = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y',
    к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts',
    ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya' };
  function asciiName(s){
    return [...s].map(c => {
      const t = TRANSLIT[c.toLowerCase()];
      if (t === undefined) return /[A-Za-z0-9._-]/.test(c) ? c : '-';
      return c === c.toLowerCase() ? t : t.charAt(0).toUpperCase() + t.slice(1);
    }).join('').replace(/-+/g, '-').replace(/^-|-$/g, '');
  }

  // --------------------------------------------------------------------
  // Batch download
  // --------------------------------------------------------------------
  // Triggers one browser download per file, staggered slightly since
  // firing several `<a download>` clicks in the same tick makes some
  // browsers silently drop all but the first.
  function downloadAll(files){
    files.forEach(({ filename, text }, i) => {
      setTimeout(() => {
        const blob = new Blob([text], { type: 'text/plain' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }, i * 250);
    });
  }

  function downloadAs(entries, p, orderNumber){
    const files = buildFiles(entries, p, orderNumber);
    if (files.length === 0) { alert('Нет обрабатываемых контуров для экспорта в G-code.'); return; }
    downloadAll(files);
    return files;
  }

  return { buildPrograms, buildFiles, downloadAs };
})();
