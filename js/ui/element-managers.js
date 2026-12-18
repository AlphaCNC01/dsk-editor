// ============================================================================
// UI element managers — one UI.createEmbeddableManager call per repeatable
// element, plus UI.ELEMENT_MANAGERS, the registry every other generic loop
// (readParams, render, buildProjectData, applyProjectData) iterates over
// instead of hand-listing every element separately. See the "Adding a new
// element" guide referenced below for the full walkthrough.
// ============================================================================

(function(){
  // Builds typeSelector.options straight from an element's own VARIANTS
  // object, instead of hand-listing {value,text} pairs a second time —
  // each variant's `sku` (the manufacturer/internal article code) and
  // `label` (a short human description) are combined into the dropdown
  // text as "SKU — label". This is the single place that reads sku/label
  // for display, so adding a new variant (new charger, new pult, new
  // underframe size, etc.) to an element file is enough on its own to
  // make it show up correctly here — no second list to remember to
  // update. Falls back to the bare key if a variant is missing sku/label
  // (shouldn't happen for anything registered properly, but avoids a
  // blank/undefined option text if it ever does).
  function optionsFromVariants(variants){
    return Object.keys(variants).map(key => {
      const v = variants[key];
      const text = v.sku && v.label ? `${v.sku} — ${v.label}` : (v.label || v.sku || key);
      return { value: key, text, hidden: !!v.hidden };
    });
  }

  // ---------- Instance-list managers ----------
  // Each repeatable element gets one manager built on the shared factory
  // (UI.createEmbeddableManager, see field-helpers.js). insetFieldsHtml
  // builds the anchor-picker + X/Y row shared by every anchor-based
  // element; only what genuinely differs between elements (labels,
  // default position, an optional type selector, or — for the USB
  // charger — a completely different one-axis shape) lives in each
  // manager below.

  // Default insetY of a part that sits on the front edge (pults, end USB
  // chargers, hubs, ...): where that edge is at the part's x — 0, or the
  // cut's depth over a corner tabletop's cut (tabletopFrontY in
  // tabletop.js) — plus `extra`. insetX is the instance's own or its
  // default. Anchors on the back edge or the sides just get `extra`.
  function frontInsetY(insetXDefault, extra = 0){
    return (inst, p) => {
      const anchor = inst.anchor || 'bottomRight';
      if (!/^bottom/.test(anchor)) return extra;
      const insetX = inst.insetX != null ? inst.insetX
        : (typeof insetXDefault === 'function' ? insetXDefault(inst, p) : insetXDefault);
      const { x } = Elements.resolveInset(anchor, insetX, 0, { minX: 0, minY: 0, maxX: p.W, maxY: p.H });
      return tabletopFrontY(p, x) + extra;
    };
  }

  // ---------- Element managers ----------
  // No static HTML for any of these sections (see UI.ensureElementSection,
  // called internally by UI.createEmbeddableManager). Their panel order is
  // set at the end of this file: the order of the element data files.
  // Top notches (T-slot / rectangular cutouts milled into the tabletop's
  // own top edge — see tabletop.js's buildTopNotchCorners): a plain
  // instance list, NOT built on createEmbeddableManager, since these
  // aren't anchor-positioned embeddable parts — a notch lives ON the
  // tabletop's own outline, positioned by a center offset along that one
  // edge, with no anchor grid, rotation, or mirror of its own.
  // UI.createInstanceListManager (the same base createEmbeddableManager
  // itself is built on) is used directly instead. Declared FIRST among
  // the managers below (before pultMgr) so its section lands right after
  // the static "Подстолье" fieldset already in index.html and before
  // every other repeatable-element section — see ensureElementSection's
  // own comment: section order is purely call order.
  const topNotchMgr = (() => {
    const { containerId, addBtnId } = UI.ensureElementSection('topNotches', 'Вырезы для проводов', 'Добавить вырез');

    const rowHtml = (inst, idx) => `
      <div class="field">
        <label>Тип выреза</label>
        <select data-field="type" data-idx="${idx}">
          <option value="tslot">Т-образный</option>
          <option value="rect">Прямоугольный</option>
        </select>
      </div>
      <div class="row2">
        <div class="field">
          <label>Ширина выреза <span class="unit">мм</span></label>
          <input type="number" data-field="width" data-idx="${idx}" value="${inst.width}" min="0" step="1">
        </div>
        <div class="field">
          <label>Смещение <span class="unit">мм</span></label>
          <input type="number" data-field="offset" data-idx="${idx}" value="${inst.offset}" step="1">
        </div>
      </div>
      <div class="field">
        <label>Скругление углов <span class="unit">мм</span></label>
        <input type="number" data-field="r" data-idx="${idx}" value="${inst.r}" min="0" step="1">
      </div>`;

    const mgr = UI.createInstanceListManager({
      containerId, addBtnId, itemLabel: 'Вырез',
      dimensionsDefault: true,
      defaults: () => ({ type: 'tslot', width: 300, offset: 0, r: 5 }),
      onChange: () => UI.render(),
      onFieldChange: () => UI.debouncedRender(),
      rowHtml,
    });

    // No anchor-based defaults to resolve (width/offset/r are always
    // concrete, never a placeholder-driven function of other params like
    // insetX/insetY elsewhere) — resolveItems is a pass-through, and
    // updatePlaceholders has nothing to refresh. Both still exist so this
    // manager plugs into the exact same ELEMENT_MANAGERS loop
    // (readParams/render/buildProjectData/applyProjectData) as every
    // anchor-based element, with no special-casing needed there.
    mgr.resolveItems = (p) => mgr.items;
    mgr.updatePlaceholders = () => {};

    return mgr;
  })();

  // The underframe's inset on the side the part is anchored to (parts with
  // a centred anchor: the plain inset).
  const frameInset = (inst, p, anchor = inst.anchor || 'bottomRight') =>
    /left$/i.test(anchor) ? underframeSideInset(p, 'left')
      : /right$/i.test(anchor) ? underframeSideInset(p, 'right') : (p.underframeInsetH || 0);
  const pultInsetX = (inst, p) => frameInset(inst, p) + (inst.type === 'embeddedUsb' || inst.type === 'jetDeskEmbedded' ? 120 : 110);
  const pultMgr = UI.createEmbeddableManager({
    key: 'pults', label: 'Пульты управления', addLabel: 'Добавить пульт',
    defaults: {
      type: 'standard',
      anchor: 'bottomRight',
      insetX: pultInsetX,
      insetY: frontInsetY(pultInsetX)
    },
    // Only the built-in pults (embeddedUsb, jetDeskEmbedded) have a pocket to route a
    // channel from (see the pult element's own cableNode, defined only on
    // that variant) — Standard has nothing for a channel to start at.
    cableTargetLabel: 'Кабель-канал',
    cableTargetWhen: (inst) => inst.type === 'embeddedUsb' || inst.type === 'jetDeskEmbedded'
  });

  const chargerMgr = UI.createEmbeddableManager({
    key: 'chargers', label: 'Беспроводные зарядки', addLabel: 'Добавить зарядку',
    defaults: { anchor: 'topRight', insetX: 225, insetY: 200 },
    cableTargetLabel: 'Кабель-канал'
  });

  // Outlet blocks and phone stands have no hand-written manager: their
  // section comes from the `ui` block of their data file (see the
  // auto-created managers at the end of this file).

  // Tray: same anchor-based insetX/insetY as every other element above —
  // default anchor is the top edge, where insetY is the inward distance
  // from the top and insetX is a left/right shift from horizontal center
  // (see ANCHOR_INSET's own comment for why that's the same field rather
  // than a separate one). Only extra markup here is the type selector.
  const trayMgr = UI.createEmbeddableManager({
    key: 'trays', label: 'Лотки для сетевого фильтра', addLabel: 'Добавить лоток',
    defaults: { type: 'HOOK', anchor: 'top', insetX: 0, insetY: 115 },
    typeSelector: { label: 'Тип лотка', options: [{value:'HOOK', text:'Лоток 60 см (HOOK)'}, {value:'60', text:'Лоток 60 см (старый)', hidden: true}, {value:'80', text:'Лоток 80 см', hidden: true}] },
    dimensionsDefault: false
  });

  // Pull-out stand: same treatment as the tray — default anchor is the
  // bottom edge, where insetY is the inward distance from the bottom: the
  // ergo notch's depth with one, or the front edge where the stand is;
  // across, under the notch's centre (it can be shifted).
  const pulloutMgr = UI.createEmbeddableManager({
    key: 'pullouts', label: 'Выдвижные подставки', addLabel: 'Добавить подставку',
    defaults: {
	  anchor: 'bottom',
	  insetX: (inst, p) => (p.notchOn ? p.notchShift : 0),
	  insetY: (inst, p) => (p.notchOn ? p.notchH : frontInsetY(0)(inst, p)), },
    dimensionsDefault: false
  });

  // USB charger: only the horizontal position is configurable — its
  // vertical position is fixed by the part's own overhang design (see the
  // usbCharger element's own comment), so it doesn't fit insetFieldsHtml's
  // X/Y shape. insetX starts unset (null) so it follows the underframe's
  // own horizontal inset + 220mm by default (see the element's
  // buildContours), same "blank = follow the underframe" pattern as the
  // pult's insets — the placeholder shows the live computed default and
  // the field is only filled in once the user actually overrides it.
  const endPartInsetX = (inst, p) => frameInset(inst, p) + 220;
  const usbChargerMgr = UI.createEmbeddableManager({
    key: 'usbChargers', label: 'Торцевые USB-зарядки', addLabel: 'Добавить USB-зарядку',
    defaults: {
      anchor: 'bottomRight',
      insetX: endPartInsetX,
      insetY: frontInsetY(endPartInsetX)
    },
    cableTargetLabel: 'Кабель-канал'
  });

  // USB-C hub: end-mounted like the USB charger above, same position
  // defaults (follows the underframe's horizontal inset + 220mm).
  const usbHubMgr = UI.createEmbeddableManager({
    key: 'usbHubs', label: 'USB-C хабы', addLabel: 'Добавить USB-C хаб',
    defaults: {
      anchor: 'bottomRight',
      insetX: endPartInsetX,
      insetY: frontInsetY(endPartInsetX)
    },
    cableTargetLabel: 'Кабель-канал'
  });

  // PC holder (подвес для системного блока): hangs under the tabletop just
  // inside the underframe's right leg. Its (0,0) is on the PC's front face,
  // level with the holder's outer (right) side, so insetY is how far the
  // PC's front sits back from the front edge and the default insetX is the
  // underframe's horizontal inset + the width of the leg's top rail (from
  // the chosen underframe's geometry) + a small gap. Bracket spacing and PC
  // size are the element's own instance parameters (js/elements/pc-holder.js).
  const RAIL_GAP = 5;
  // Width of the leg's top rail (the part under the tabletop along its
  // depth): the leg's tall shapes (>= 60 % of the leg's depth) starting at
  // its outer edge. The foot (RH60's long slot) starts further in and isn't
  // under the tabletop, so it doesn't count.
  function underframeRailWidth(type){
    const data = type && Elements.def('underframe').variants[type];
    if (!data) return 0;
    const all = Shapes.bounds(data.shapes);
    const rails = data.shapes.filter(s => s.type !== 'hole').map(s => Shapes.bounds([s]))
      .filter(b => b.minX <= 1 && b.maxY - b.minY >= 0.6 * (all.maxY - all.minY));
    return rails.length ? Math.max(...rails.map(b => b.maxX)) : 0;
  }
  const pcHolderInsetX = (inst, p) => Math.round(frameInset(inst, p) + underframeRailWidth(p.underframeType) + RAIL_GAP);
  const pcHolderMgr = UI.createEmbeddableManager({
    key: 'pcHolders', label: 'Подвесы для ПК', addLabel: 'Добавить подвес',
    defaults: {
      anchor: 'bottomRight',
      insetX: pcHolderInsetX,
      insetY: frontInsetY(pcHolderInsetX, 50)
    }
  });

  // Top notches (T-slot / rectangular cutouts milled into the tabletop's
  // own top edge) — see the topNotchMgr declaration near the top of this
  // file, right after the comment block, and its own entry in
  // ELEMENT_MANAGERS below. Moved there so its section appears first in
  // the controls panel (right after "Подстолье"), while still keeping
  // this file's convention of one declaration per manager.

  const cablePocketMgr = UI.createEmbeddableManager({
    key: 'cablePockets', label: 'Кабельные выемки', addLabel: 'Добавить выемку',
    defaults: { type: 'big' },
    // Each type's own position defaults, as a flat object — cleaner than
    // one function per field with a type check baked inside, and reads
    // the same way regardless of how many types this grows to later.
    typeDefaults: {
      big: {
        anchor: 'right',
        insetX: (inst, p) =>
          p.underframeType === "60" ? frameInset(inst, p, inst.anchor || 'right') + 320 :
          p.underframeType === "70" ? frameInset(inst, p, inst.anchor || 'right') + 350 :
          400,
        insetY: (inst, p) => p.underframeInsetV + underframeBaseY(p) / 2,
      },
      small: {
        anchor: 'top',
        insetX: (inst, p) => {
          const tray = p.trays && p.trays[0];
          if (!tray || !tray.type || tray.type === 'none') return 250;
          if (tray.type === 'HOOK') return (tray.insetX || 0) + 250;
          if (tray.type === '60') return (tray.insetX || 0) + 250;
          if (tray.type === '80') return (tray.insetX || 0) + 400;
          return 250;
        },
        insetY: (inst, p) => {
          const tray = p.trays && p.trays[0];
          if (!tray || !tray.type || tray.type === 'none') return 115;
          return tray.insetY || 0;
        },
      },
    },
    typeSelector: {
      label: 'Тип выемки',
      options: optionsFromVariants(Elements.def('cablePocket').variants)
    },
    dimensionsDefault: false
  });

  // ---------- Registry of every list-based element manager ----------
  // Every simple embeddable element (anything using UI.createEmbeddableManager
  // above) is registered here ONCE, under the same key its geometry code
  // reads from `p` (see registerSimpleEmbeddable's own paramsKey) and the
  // same key its data is saved/restored under in project files. Adding a
  // new simple element to the whole app — geometry, UI, params wiring,
  // save/load — needs exactly ONE new entry here, instead of hand-editing
  // resolveItems/updatePlaceholders/buildProjectData/setItems separately
  // (those four now just loop over this list). See the "Adding a new
  // element" guide at the top of the js/elements/ directory (GUIDE.md)
  // for the full walkthrough.
  UI.ELEMENT_MANAGERS = [
    { key: 'topNotches', mgr: topNotchMgr },
    { key: 'pults', mgr: pultMgr },
    { key: 'chargers', mgr: chargerMgr },
    { key: 'trays', mgr: trayMgr },
    { key: 'pullouts', mgr: pulloutMgr },
    { key: 'usbChargers', mgr: usbChargerMgr },
    { key: 'usbHubs', mgr: usbHubMgr },
    { key: 'pcHolders', mgr: pcHolderMgr },
    { key: 'cablePockets', mgr: cablePocketMgr },
  ];

  // ---------- Managers from element data ----------
  // An element whose data file has a `ui` block and no hand-written
  // manager above gets one here, in data-file order: a new simple element
  // needs nothing in this file. Hand-written managers are for elements
  // whose defaults are functions of other params (follow the underframe,
  // the tray, ...) or that are cable-channel sources.
  for (const def of Elements.allDefs()) {
    if (!def.paramsKey || !def.ui) continue;
    if (UI.ELEMENT_MANAGERS.some(m => m.key === def.paramsKey)) continue;
    const mgr = UI.createEmbeddableManager({ key: def.paramsKey, ...def.ui });
    UI.ELEMENT_MANAGERS.push({ key: def.paramsKey, mgr });
  }

  // Light: an 18 mm profile along the tabletop, right behind the
  // underframe's beams. Its default length and place follow everything else
  // on the tabletop, so it is registered after all the other managers
  // (readParams resolves them in this order).
  const LIGHT_WIDTH = 18;
  const LIGHT_MIN_GAP = LIGHT_WIDTH + 6; // a strip narrower than this doesn't take the profile
  const LIGHT_FROM_BEAM = 50;            // at most, beam edge to the profile's centre
  const LIGHT_RAIL_GAP = 20;             // profile's end to the leg's top rail

  // About 80 % of the tabletop's width, between the underframe's rails
  // (centred on the tabletop, so a shifted frame's leg further in limits it).
  function lightLength(p){
    const rail = underframeRailWidth(p.underframeType);
    const between = rail ? p.W - 2 * ((p.underframeInsetH || 0) + Math.abs(p.underframeShift || 0) + rail + LIGHT_RAIL_GAP) : p.W;
    return Math.max(100, Math.min(Math.round(p.W * 0.8 / 50) * 50, Math.floor(between / 50) * 50));
  }

  // Default centre: the middle of the tabletop's width, in the first free
  // strip behind the underframe's beams (what stands in the way: the tray's
  // brackets, pockets, cutouts, ...), or halfway down the tabletop without
  // an underframe.
  function lightCenter(inst, p){
    const bounds = { minX: 0, minY: 0, maxX: p.W, maxY: p.H };
    const x = inst.insetX != null ? Elements.resolveInset(inst.anchor, inst.insetX, 0, bounds).x : p.W / 2;
    const half = (inst.length != null ? inst.length : lightLength(p)) / 2;
    const boxesOf = (element) => (element.buildContours(p) || [])
      .filter(({ layer }) => {
        const def = Layers.get(layer);
        return def && !def.cnc && !['OUTLINE', 'PHYSICAL_BELOW', 'DIMENSIONS'].includes(layer);
      })
      .map(({ contour }) => Shapes.partsBounds([{ verts: contour }]))
      // the legs' rails run across the whole depth: the length keeps clear of them
      .filter(b => b && b.maxX > x - half && b.minX < x + half && b.maxY - b.minY < p.H / 2);
    const beams = boxesOf(Elements.all().find(e => e.id === 'underframe'));
    const start = beams.length ? Math.max(...beams.map(b => b.maxY)) : p.H / 2 - LIGHT_FROM_BEAM;
    const others = Elements.all()
      .filter(e => e.paramsKey && e.paramsKey !== 'lights')
      .flatMap(boxesOf).filter(b => b.maxY > start).sort((a, b) => a.minY - b.minY);
    let from = start, to = p.H;
    for (const b of others) {
      if (b.minY - from >= LIGHT_MIN_GAP) { to = b.minY; break; }
      from = Math.max(from, b.maxY);
    }
    // No room between the beams and the back edge: next to the beams, for
    // the user to see the clash and move something.
    if (p.H - from < 2 * LIGHT_FROM_BEAM) { from = start; to = start + LIGHT_MIN_GAP; }
    const fromBack = p.H - Math.min((from + to) / 2, from + LIGHT_FROM_BEAM);
    return { x, y: p.H - Math.round(fromBack / 5) * 5 };
  }
  const lightInset = (axis) => (inst, p) =>
    Elements.insetsForPoint(inst.anchor, lightCenter(inst, p), { minX: 0, minY: 0, maxX: p.W, maxY: p.H })[axis];

  UI.ELEMENT_MANAGERS.push({ key: 'lights', mgr: UI.createEmbeddableManager({
    key: 'lights', label: 'Подсветка', addLabel: 'Добавить подсветку',
    defaults: { anchor: 'top', insetX: lightInset('insetX'), insetY: lightInset('insetY') },
    paramDefaults: { length: (inst, p) => lightLength(p) },
  }) });

  // Light's power supply pocket (js/elements/light-psu.js): no type of its
  // own, it follows the light with the same number (or the first one): LED
  // or RGB with the controller. By default in the middle of the depth at the
  // right edge, its near side 50 mm in from the leg's top rail, along it.
  // Registered after the lights: readParams has resolved them by then.
  const PSU_FROM_RAIL = 50;
  const psuVariants = Elements.def('lightPsu').variants;
  const lightTypeFor = (p, i) => {
    const lights = p.lights || [];
    const light = lights[i] || lights[0];
    return light && psuVariants[light.type] ? light.type : 'led';
  };
  const psuMgr = UI.createEmbeddableManager({
    key: 'lightPsus', label: 'Блоки питания подсветки', addLabel: 'Добавить блок питания',
    typeSelector: { label: 'Тип', options: [] },
    defaults: {
      anchor: 'right',
      insetX: (inst, p) => {
        const type = lightTypeFor(p, psuMgr.items.indexOf(inst));
        const pocket = psuVariants[type].shapes.find(s => s.name === 'выборка');
        const anchor = inst.anchor || 'right';
        return Math.round(frameInset(inst, p, anchor) + underframeRailWidth(p.underframeType) + PSU_FROM_RAIL + pocket.w / 2);
      },
      insetY: 0,
    },
    dimensionsDefault: false,
  });
  const psuResolve = psuMgr.resolveItems;
  psuMgr.resolveItems = (p) => psuResolve(p).map((it, i) => ({ ...it, type: lightTypeFor(p, i) }));
  UI.ELEMENT_MANAGERS.push({ key: 'lightPsus', mgr: psuMgr });

  // Light's button: on the front edge like the end USB parts, by default at
  // the left leg (they default to the right one); set into the underside
  // 40 mm in from the edge. Its channel goes to the power supply pocket by
  // itself (cable-channels.js).
  const buttonInsetX = (inst, p) => frameInset(inst, p) + 220;
  UI.ELEMENT_MANAGERS.push({ key: 'lightButtons', mgr: UI.createEmbeddableManager({
    key: 'lightButtons', label: 'Кнопки подсветки', addLabel: 'Добавить кнопку',
    defaults: {
      anchor: 'bottomLeft',
      insetX: buttonInsetX,
      insetY: (inst, p) => frontInsetY(buttonInsetX, inst.type === 'bottom' ? 40 : 0)(inst, p),
    },
  }) });

  // Panel order of the element sections: the order of the data files in
  // index.html (the elements:begin block), right after the top-notch
  // section, whether a section's manager is hand-written or automatic.
  let prev = document.getElementById('topNotchesList').closest('fieldset');
  for (const def of Elements.allDefs()) {
    const list = def.paramsKey && document.getElementById(`${def.paramsKey}List`);
    if (!list) continue;
    const section = list.closest('fieldset');
    prev.after(section);
    prev = section;
  }
})();
