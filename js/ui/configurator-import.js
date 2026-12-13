// ============================================================================
// ConfiguratorImport — turns a state exported by the deskos.ru tabletop
// configurator (expert mode), or an ERP order card that carries one, into
// this app's own project format ('tabletop-layout-project', see
// app-project.js), so it can be loaded through the normal "Загрузить" path.
//
// Accepted input text (see parseText):
//   - the configurator's JSON itself ({"L":1100,"W":600,"shape":"ergo",...})
//   - the configurator's share link — its state lives in the URL hash as
//     "#c=<base64 of that same JSON>"
//   - the bare base64 string from such a hash
//   - an ERP order card (GET erp.deskos.ru/api/v1/orders/{order}): its
//     table kit's `config_raw` is that same configurator JSON, and the card
//     adds what the configurator doesn't know — the actual underframe
//     product, the embedded SST pult, drawers — plus the order number
//   - a project file this app saved itself (passed through untouched)
//
// Pure functions, no DOM: loaded before app-project.js, which calls
// ConfiguratorImport.parseText().
//
// What maps and what doesn't:
//   L, W, thickness, rTop/rBottom/rNotch, wood      -> same-named form fields
//   shape 'ergo' + ergoOuter/ergoInner/ergoD         -> ergonomic notch
//   frame* + frameInset                              -> underframe (ERP card:
//                                                       by the frame product)
//   underframe                                       -> its pair of pults
//   items.cable[]                                    -> top wire notches
//   opts.wireless/usb + pos.wireless/usb             -> charger instances
//   items.outlets[]                                  -> outlet blocks
//   items.hook[]                                     -> HOOK tray
//   items.hub[]                                      -> USB-C hubs
//   items.phone[]                                    -> phone stands
//   opts.pcHanger + hangerSide                       -> PC holder
//   ERP: "Встроенный пульт SST"                      -> embeddedUsb pult +
//                                                       big cable pocket
//   ERP: "Выдвижной ящик 610мм"                      -> drawer610 pull-out
//   cable channels                                   -> SST pult -> big pocket; end USB
//                                                       -> small pocket by the tray; wireless
//                                                       -> nearest T-slot (none without one)
//   opts.light, other ERP extras                     -> warning only (no
//                                                       element yet)
//   shape 'corner', fit.*                            -> NOT supported here;
//     'corner' aborts the import, fit.* is only the configurator's laptop/monitor
//     preview and has no counterpart in a drawing).
//
// Positions: an element with fx/fy gets them; one without (older "v1"
// orders carry none) is left to the element's own default placement — the
// same spot "+ Добавить" would put it — and the import warns about it.
// ============================================================================
const ConfiguratorImport = (() => {
  // Used when the configurator leaves ergoOuter/ergoInner/ergoD as null
  // ("site default"): the sizes the site itself draws and dimensions
  // (45 / 33 / 4 cm) for an untouched ergo notch.
  const ERGO_DEFAULTS = { outer: 450, inner: 330, depth: 40 };

  // Thickness options the form's <select> actually has.
  const THICKNESS_OPTIONS = [30, 40];

  // Radius used for imported wire notches (the configurator has no field
  // for it); same as the notch list's own default in element-managers.js.
  const TOP_NOTCH_RADIUS = 5;

  // Plain configurator JSON only knows the site's frame model: the regular
  // frame ('std') is taken as our '60', the reinforced one ('pro') as '70'.
  // Anything non-electric (or unknown) becomes "no underframe".
  const UNDERFRAME_BY_MODEL = { std: '60', pro: '70' };

  // An ERP card names the actual frame product ("Подъемное подстолье Deskos
  // DM70 усиленное, черное"); its article picks our underframe. VL70 is the
  // internal article of the supplier's X2DM-PRO.
  const UNDERFRAME_BY_ARTICLE = [
    [/\bST60\b/i, '60'],
    [/\bST70\b/i, '70'],
    [/\bDM70\b/i, 'MoveDesk-MAX'],
    [/\bRH60\b/i, 'Rival-Home'],
    [/\bVL70\b|X2DM-?PRO/i, 'X2DM-PRO'],
    [/\bDMDF\b/i, 'DMDF'],
  ];

  // The pult pair each underframe ships with (pult variants in
  // js/elements/pult.js).
  const PULT_BY_UNDERFRAME = {
    '60': 'standard', '70': 'standard', 'MoveDesk-MAX': 'moveDeskMax',
    'Rival-Home': 'rivalHome', 'DMDF': 'dmdf', 'X2DM-PRO': 'x2dmPro',
  };

  // fy of embedded parts is a fraction of the tabletop depth, measured from
  // the ergo-notch edge (bottom edge in this app) — confirmed against the
  // site's own drawing and against ERP's x_mm/y_mm.
  const FY_FROM_NOTCH_EDGE = true;

  // Options of the form's finish-colour <select> (#woodTint).
  const TINTS = ['natural', 'white', 'honey', 'walnut', 'wenge', 'gray'];

  const LIGHT_LABELS = { rgb: 'RGB с пультом', white: 'обычная' };

  function isConfigurator(obj){
    return !!obj && typeof obj === 'object' && typeof obj.shape === 'string'
      && Number.isFinite(obj.L) && Number.isFinite(obj.W);
  }

  // An ERP order card: { number, items: [{ kit: { config_raw, components } }] }.
  function isErpOrder(obj){
    return !!obj && typeof obj === 'object' && Array.isArray(obj.items)
      && typeof obj.number === 'string';
  }

  function num(v, fallback){
    return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
  }
  const has = (v) => typeof v === 'number' && Number.isFinite(v);

  function underframeFromModel(c){
    if (c.frameKind !== 'electric') return 'none';
    return UNDERFRAME_BY_MODEL[c.frameModel] || 'none';
  }

  // erp: { components, manualFeatures, itemNames } from an ERP card, or null.
  // itemNames: the order's other lines — an extra like the SST pult is
  // sometimes sold as its own line instead of a kit component.
  function convert(c, erp = null){
    const warnings = [];
    const defaulted = []; // element names placed by default (no fx/fy)
    if (c.shape === 'corner') {
      throw new Error('Угловая столешница (shape: "corner") в редакторе не поддерживается.');
    }
    if (c.shape !== 'ergo' && c.shape !== 'rect') {
      warnings.push(`Неизвестная форма «${c.shape}» — импортирована как прямоугольная.`);
    }

    const L = c.L, W = c.W;
    const thickness = THICKNESS_OPTIONS.reduce((best, t) =>
      Math.abs(t - c.thickness) < Math.abs(best - c.thickness) ? t : best, THICKNESS_OPTIONS[0]);
    if (Number.isFinite(c.thickness) && !THICKNESS_OPTIONS.includes(c.thickness)) {
      warnings.push(`Толщина ${c.thickness} мм недоступна — выбрана ${thickness} мм.`);
    }

    // ---- underframe ----
    let underframeType = underframeFromModel(c);
    const components = (erp && erp.components) || [];
    const frame = components.find(x => /подстолье/i.test(x.type || ''));
    if (frame) {
      const name = (frame.product && frame.product.name) || frame.type;
      const hit = UNDERFRAME_BY_ARTICLE.find(([re]) => re.test(name));
      underframeType = hit ? hit[1] : 'none';
      if (!hit) warnings.push(`Подстолья «${name}» нет в редакторе — поставлено «без подстолья».`);
    }

    const ergo = c.shape === 'ergo';
    const values = {
      rectW: L,
      rectH: W,
      rectThickness: String(thickness),
      notchOn: ergo,
      underframeType,
      underframeInsetH: num(c.frameInset, 50),
    };
    if (Number.isFinite(c.rTop)) values.rTop = c.rTop;
    if (Number.isFinite(c.rBottom)) values.rBottom = c.rBottom;
    if (Number.isFinite(c.rNotch)) values.rNotch = c.rNotch;
    if (ergo) {
      values.notchBottom = num(c.ergoOuter, ERGO_DEFAULTS.outer);
      values.notchTop = num(c.ergoInner, ERGO_DEFAULTS.inner);
      values.notchH = num(c.ergoD, ERGO_DEFAULTS.depth);
    }
    if (TINTS.includes(c.wood)) values.woodTint = c.wood;
    else if (c.wood) warnings.push(`Оттенок «${c.wood}» неизвестен — цвет отделки не изменён.`);

    const items = c.items || {};
    const opts = c.opts || {}, pos = c.pos || {};

    // ---- top wire notches ----
    const topNotches = [];
    for (const it of items.cable || []) {
      const type = it.type === 'rect' ? 'rect' : (it.type === 'tslot' || it.type === 't') ? 'tslot' : null;
      if (!type) { warnings.push(`Вырез для проводов типа «${it.type}» пропущен.`); continue; }
      topNotches.push({
        type,
        width: num(it.width, 300),
        offset: Math.round((num(it.fx, 0.5) - 0.5) * L),
        r: TOP_NOTCH_RADIUS,
      });
    }

    // fx/fy are fractions of the tabletop (see FY_FROM_NOTCH_EDGE). Without
    // them the instance keeps only its type: the element manager fills in
    // its default anchor and insets on load.
    const place = (p, label, extra = {}) => {
      p = p || {};
      if (!has(p.fx) || !has(p.fy)) { defaulted.push(label); return { ...extra }; }
      return {
        ...extra,
        anchor: FY_FROM_NOTCH_EDGE ? 'bottomLeft' : 'topLeft',
        insetX: Math.round(p.fx * L),
        insetY: Math.round(p.fy * W),
      };
    };
    // Front-edge parts (end USB charger, USB-C hub): only fx matters.
    const placeFront = (p, label, extra = {}) => {
      p = p || {};
      if (!has(p.fx)) { defaulted.push(label); return { ...extra }; }
      return { ...extra, anchor: 'bottomLeft', insetX: Math.round(p.fx * L), insetY: 0 };
    };

    // The site's "hook" ("подвес" on its drawing) is the HOOK 60 cm power-strip
    // tray: 60 cm body with two end brackets, centered on (fx, fy).
    const trays = (items.hook || []).map(h => place(h, 'лоток', { type: 'HOOK' }));
    const outletBlocks = (items.outlets || []).map(o => place(o, 'блок розеток'));
    const phoneStands = (items.phone || []).map(o => place(o, 'паз под телефон'));
    const usbHubs = (items.hub || []).map(h => placeFront(h, 'USB-C хаб'));
    const chargers = opts.wireless ? [place(pos.wireless, 'беспроводная зарядка')] : [];
    const usbChargers = opts.usb ? [placeFront(pos.usb, 'торцевая USB-зарядка')] : [];

    // PC holder: the configurator only says which side. The default
    // placement is the right-hand one; the left one is its mirror image
    // (mirror 'vertical' = across a vertical axis, see Geo.mirror).
    const pcHolders = [];
    if (opts.pcHanger) {
      pcHolders.push(c.hangerSide === 'left' ? { anchor: 'bottomLeft', mirror: 'vertical' } : { anchor: 'bottomRight' });
    }

    // ---- ERP-only extras: SST pult, drawers, things with no element yet ----
    const featureNames = [
      ...components.map(x => x.type || ''),
      ...((erp && erp.manualFeatures) || []).map(x => x.label || ''),
      ...((erp && erp.itemNames) || []),
    ];
    const hasFeature = (re) => featureNames.some(n => re.test(n));
    const featureQty = (re) => {
      const comp = components.find(x => re.test(x.type || ''));
      return comp ? Math.max(1, num(comp.qty_per_set, num(comp.qty, 1))) : (hasFeature(re) ? 1 : 0);
    };

    // Pults: the embedded SST pult replaces the underframe's pair, and
    // comes with the big cable pocket its wiring runs through.
    let pults = [];
    const cablePockets = [];
    if (hasFeature(/пульт\s*SST/i)) {
      pults = [{ type: 'embeddedUsb', anchor: 'bottomRight', cableTarget: 'bigPocket:0' }];
      cablePockets.push({ type: 'big' });
    } else if (PULT_BY_UNDERFRAME[underframeType]) {
      const type = PULT_BY_UNDERFRAME[underframeType];
      pults = [{ type, anchor: 'bottomRight' }, { type, anchor: 'bottomLeft' }];
    }

    // Cable channels, the way the user routes them by hand (checked against
    // the existing projects): wires go into the power-strip tray. The end
    // USB charger runs into a small cable pocket, whose default spot is
    // next to the tray (see the cablePockets manager). The wireless charger
    // runs into the nearest T-slot cutout if there is one; without a T-slot
    // it gets no channel. Adjust in the editor if a table needs it.
    const tslots = topNotches.map(t => ({ t, x: L / 2 + t.offset }))
      .filter(({ t }) => t.type === 'tslot');
    const chargerX = (ch) => ch.anchor ? ch.insetX : L - 225; // default: topRight, 225
    if (tslots.length) {
      for (const ch of chargers) {
        const x = chargerX(ch);
        let best = 0;
        tslots.forEach((s, i) => { if (Math.abs(s.x - x) < Math.abs(tslots[best].x - x)) best = i; });
        ch.cableTarget = 'tslot:' + best;
      }
    }
    if (usbChargers.length) {
      for (const u of usbChargers) u.cableTarget = 'smallPocket:0';
      cablePockets.push({ type: 'small' });
    }

    const pullouts = [];
    const drawers610 = featureQty(/ящик\s*610/i);
    for (let i = 0; i < drawers610; i++) pullouts.push({ type: 'drawer610' });
    if (drawers610 > 1) warnings.push(`Выдвижных ящиков ${drawers610} — все поставлены в одно место, расставьте их вручную.`);

    const missing = [];
    if (opts.light) missing.push('подсветка' + (LIGHT_LABELS[c.lightType] ? ` (${LIGHT_LABELS[c.lightType]})` : ''));
    if (hasFeature(/кнопк\w*\s+включения/i)) missing.push('кнопка включения ПК');
    if (hasFeature(/Алис/i)) missing.push('посадочное место для Алисы Мини');
    const otherDrawer = components.find(x => /ящик/i.test(x.type || '') && !/610/.test(x.type || ''));
    if (otherDrawer) missing.push(otherDrawer.type);
    if (missing.length) warnings.push('Нет в редакторе, не перенесено: ' + missing.join(', ') + '.');

    if (defaulted.length) {
      warnings.push('В заказе нет координат — поставлено по умолчанию: ' + [...new Set(defaulted)].join(', ') + '.');
    }

    return {
      project: {
        fileType: 'tabletop-layout-project',
        version: 2, // = PROJECT_FILE_VERSION in app-project.js
        values,
        instances: {
          topNotches, pults, chargers, usbChargers, usbHubs, outletBlocks,
          phoneStands, trays, pullouts, pcHolders, cablePockets,
        },
      },
      warnings,
    };
  }

  // ERP order card -> project: the table kit's config_raw through convert(),
  // plus the card's components and the order number.
  function convertErpOrder(order){
    const kits = order.items.filter(it => it && it.kit);
    if (!kits.length) {
      throw new Error(`В заказе ${order.number} нет конфигурации стола (старые заказы заведены в ERP только текстом).`);
    }
    const kit = kits[0].kit;
    if (!isConfigurator(kit.config_raw)) {
      throw new Error(`В заказе ${order.number} конфигурация стола в неизвестном формате.`);
    }
    const { project, warnings } = convert(kit.config_raw, {
      components: kit.components || [],
      manualFeatures: kit.manual_features || [],
      itemNames: order.items.filter(it => it && !it.kit).map(it => it.name || ''),
    });
    project.values.orderNumber = order.number;
    if (kits.length > 1) warnings.unshift(`В заказе ${kits.length} стола — загружен первый.`);
    return { project, warnings };
  }

  function base64ToText(b64){
    const s = b64.replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(s + '==='.slice((s.length + 3) % 4));
    const bytes = Uint8Array.from(bin, ch => ch.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  }

  // Returns { data, warnings } where data is ready for UI.applyProjectData.
  function parseText(text){
    const trimmed = String(text).replace(/^﻿/, '').trim();
    let obj;
    if (trimmed.startsWith('{')) {
      obj = JSON.parse(trimmed);
    } else {
      const m = trimmed.match(/[#&?]c=([^&\s]+)/);
      const payload = decodeURIComponent(m ? m[1] : trimmed);
      try { obj = JSON.parse(base64ToText(payload)); }
      catch (err) { throw new Error('не удалось разобрать содержимое как JSON или ссылку конфигуратора'); }
    }
    if (obj && obj.fileType === 'tabletop-layout-project') return { data: obj, warnings: [] };
    if (isErpOrder(obj)) {
      const { project, warnings } = convertErpOrder(obj);
      return { data: project, warnings };
    }
    if (isConfigurator(obj)) {
      const { project, warnings } = convert(obj);
      return { data: project, warnings };
    }
    throw new Error('Файл не похож ни на проект столешницы, ни на экспорт конфигуратора, ни на заказ из ERP.');
  }

  return { parseText, convert, convertErpOrder, isConfigurator, isErpOrder };
})();
