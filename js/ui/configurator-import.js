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
//   shape 'corner' + cornerSide/cornerW/cornerD      -> corner tabletop; parts
//                                                       on the front edge over
//                                                       the cut sit on its edge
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
//   opts.light + lightType (ERP: "Подсветка ...")    -> light, default place
//   ERP: "Встроенный пульт SST"                      -> embeddedUsb pult +
//                                                       big cable pocket
//   ERP: "Выдвижной ящик 610мм"                      -> drawer610 pull-out
//   cable channels                                   -> SST pult -> big pocket; end USB
//                                                       -> small pocket by the tray; wireless
//                                                       -> nearest T-slot (none without one)
//   items.outlets[].color                            -> saved, not drawn
//   ERP: frame article, manager's comments           -> saved, not drawn
//   what has no element or no geometry here (PC button,
//   Alice, unknown frames and hubs, ...)             -> "Нет на чертеже" list
//                                                       (orderExtras) + warning
//   fit.*                                            -> NOT imported: only
//     the configurator's laptop/monitor preview, no counterpart in a drawing.
//   shape 'custom' ("Ваша форма")                    -> rectangle + warning
//
// Positions: an element with fx/fy gets them; one without (older "v1"
// orders carry none) is left to the element's own default placement — the
// same spot "+ Добавить" would put it — and the import warns about it.
// ============================================================================
const ConfiguratorImport = (() => {
  // Used when the configurator leaves ergoOuter/ergoInner/ergoD as null
  // ("site default"): the real default ergo notch, the same as the form's
  // own defaults in index.html (68 / 57 / 5 cm).
  const ERGO_DEFAULTS = { outer: 680, inner: 570, depth: 50 };

  // Thickness options the form's <select> actually has.
  const THICKNESS_OPTIONS = [30, 40];

  // Radius used for imported wire notches (the configurator has no field
  // for it); same as the notch list's own default in placement.js.
  const TOP_NOTCH_RADIUS = 5;

  // Plain configurator JSON only knows the site's frame model, not the frame
  // actually sold: 'std' (P60) is taken as RH60, 'pro' (P70) as DM70 — what
  // ERP orders usually carry for them. An ERP card gives the exact one.
  // Anything non-electric (or unknown) becomes "no underframe".
  const UNDERFRAME_BY_MODEL = { std: 'Rival-Home', pro: 'MoveDesk-MAX' };

  // An ERP card names the actual frame product ("Подъемное подстолье Deskos
  // DM70 усиленное, черное"); its article picks our underframe. VL70 is the
  // internal article of the supplier's X2DM-PRO.
  /** @type {[RegExp, string][]} */
  const UNDERFRAME_BY_ARTICLE = [
    [/\bST60\b/i, '60'],
    [/\bST70\b/i, '70'],
    [/\bDM70\b/i, 'MoveDesk-MAX'],
    [/\bDM60\b/i, 'MoveDesk-Opti'],
    [/\bRH60\b/i, 'Rival-Home'],
    [/\bVL70\b|X2DM-?PRO/i, 'X2DM-PRO'],
    [/\bDMDF\b/i, 'DMDF'],
    // Corner frame LC (the suffix is the colour: LC-BK). ERP doesn't tell the
    // versions apart: an order gets the current one, PE334.
    [/\bPE333\b/i, 'PE333'],
    [/\bPE334\b|\bLC-[A-Z]{1,3}\b/i, 'PE334'],
  ];

  // USB hub types of the configurator -> our variants. A type that isn't
  // here goes to the "Нет на чертеже" list, never drawn as another one.
  const HUB_VARIANTS = { '2usb2c': 'standard', '4usb': '4usb' };
  const HUB_ARTICLES = { 'USB-HUB-60-2USB2C': 'standard', 'USB-HUB-60-4USB': '4usb' };

  // Order lines besides the table that concern it (the rest are services,
  // cabinets, shelves, ...).
  const TABLE_EXTRA_LINE = /ящик|подвес|лоток|клавиатур|подсветк|площадк|Алис|кнопк|розет|зарядк|хаб|hub/i;
  const OTHER_GOODS = /^\s*(стол|столешница|тумба|стационарный|подъ[её]мный|маникюрный|стеллаж)(?=\s|$)/i;
  // Stands on the floor by itself, nothing to do with the tabletop.
  const FREE_STANDING = /подставка для ПК/i;

  // The pult pair each underframe ships with (pult variants in
  // js/elements/pult.js).
  const PULT_BY_UNDERFRAME = {
    '60': 'standard', '70': 'standard', 'MoveDesk-MAX': 'moveDeskMax', 'MoveDesk-Opti': 'moveDeskMax',
    'Rival-Home': 'rivalHome', 'DMDF': 'dmdf', 'X2DM-PRO': 'x2dmPro',
    'PE333': 'standard', 'PE334': 'standard', // StolStoya: pult ST
  };

  // fy of embedded parts is a fraction of the tabletop depth, measured from
  // the ergo-notch edge (bottom edge in this app) — confirmed against the
  // site's own drawing and against ERP's x_mm/y_mm.
  const FY_FROM_NOTCH_EDGE = true;

  // Options of the form's finish-colour <select> (#woodTint).
  const TINTS = ['natural', 'white', 'honey', 'walnut', 'wenge', 'gray'];

  // The configurator's lightType and ERP's component variant -> our variants.
  const LIGHT_VARIANTS = { rgb: 'rgb', white: 'led', led: 'led' };

  // Corner cut of a 'corner' configurator state, sized as the configurator
  // sizes it: a blank width is L − 300, a blank depth min(240, W − 600);
  // both rounded to 10 mm and kept within width 200…L − 300, depth
  // 100…W − 250.
  function cornerCut(c){
    const round10 = (v) => Math.round(v / 10) * 10;
    const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
    const w = clamp(round10(num(c.cornerW, c.L - 300)), 200, Math.max(200, c.L - 300));
    const d = clamp(round10(num(c.cornerD, Math.min(240, c.W - 600))), 100, Math.max(100, c.W - 250));
    const side = c.cornerSide === 'right' ? 'right' : 'left';
    return { side, w, d, x0: side === 'right' ? c.L - w : 0, x1: side === 'right' ? c.L : w };
  }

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

  // A manager's comment without what the site and the configurator put into
  // it (specification, price, links) and without the client's contacts and
  // bank details: project files get passed around.
  const COMMENT_NOISE = new RegExp('^\\s*(?:' + [
    '🛒.*', '📦.*', '💰.*', '💳.*', '🔧.*', '📍.*', '📧.*', '📞.*', '📱.*', '👤.*', '🏢.*', '🧾.*', '📎.*',
    '•\\s*Стол DESKOS.*', 'Стол DESKOS Конфигуратор.*', 'Стол \\d+ × \\d+ см, толщина.*',
    '(?:Форма|Толщина|Цвет столешницы|Подстолье|Пульт|Опции|Доп\\. опции|Итого): .*',
    '.*Адрес(?: доставки)?:.*', 'Ссылка на конфигурацию:.*', 'Клиент сохранил конфигурацию.*',
  ].join('|') + ')\\s*$', 'u');
  function cleanComment(text){
    return String(text || '')
      .replace(/Реквизиты:[\s\S]*$/, '')
      .split(/\r?\n/)
      .filter(line => !COMMENT_NOISE.test(line))
      .map(line => line
        .replace(/^\s*💬\s*Комментарий:\s*(?:Заказ:.*?(?:Комментарий:\s*|$))?/u, 'Клиент: ')
        .replace(/^\s*Комментарий клиента:\s*/, 'Клиент: ')
        .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, '…')
        .replace(/(?:\+7|\b8)[\s(-]*\d{3}[\s)-]*\d{3}[\s-]*\d{2}[\s-]*\d{2}\b/g, '…')
        .trim())
      .filter(line => !/^Клиент:\s*(?:Нет)?$/.test(line))
      .filter((line, i, all) => line && all.indexOf(line) === i)
      .join('\n');
  }

  // erp: { components, manualFeatures, itemNames } from an ERP card, or null.
  // itemNames: the order's other lines — an extra like the SST pult is
  // sometimes sold as its own line instead of a kit component.
  function convert(c, erp = null){
    const warnings = [];
    const defaulted = []; // element names placed by default (no fx/fy)
    if (c.shape !== 'ergo' && c.shape !== 'rect' && c.shape !== 'corner') {
      warnings.push(`Неизвестная форма «${c.shape}» — импортирована как прямоугольная.`);
    }

    const L = c.L, W = c.W;
    const thickness = THICKNESS_OPTIONS.reduce((best, t) =>
      Math.abs(t - c.thickness) < Math.abs(best - c.thickness) ? t : best, THICKNESS_OPTIONS[0]);
    if (Number.isFinite(c.thickness) && !THICKNESS_OPTIONS.includes(c.thickness)) {
      warnings.push(`Толщина ${c.thickness} мм недоступна — выбрана ${thickness} мм.`);
    }

    // ---- underframe ----
    const extras = []; // ordered, but not on the drawing
    let underframeType = underframeFromModel(c);
    const components = (erp && erp.components) || [];
    const frame = components.find(x => /подстолье/i.test(x.type || ''));
    if (frame) {
      const name = (frame.product && frame.product.name) || frame.type;
      // The corner frame's name carries no article ("Подъемное угловое
      // подстолье Deskos, черное"): match the article too.
      const article = (frame.product && frame.product.article) || '';
      const hit = UNDERFRAME_BY_ARTICLE.find(([re]) => re.test(name) || re.test(article));
      underframeType = hit ? hit[1] : 'none';
      if (!hit) extras.push(name);
    }

    const ergo = c.shape === 'ergo';
    const cut = c.shape === 'corner' ? cornerCut(c) : null;
    const values = {
      rectW: L,
      rectH: W,
      rectThickness: String(thickness),
      tabletopShape: cut ? 'corner' : ergo ? 'ergo' : 'rect',
      underframeType,
      underframeInsetH: num(c.frameInset, 50),
      frameArticle: (frame && frame.product && frame.product.article) || '',
      orderComment: '',
    };
    if (Number.isFinite(c.rTop)) values.rTop = c.rTop;
    if (Number.isFinite(c.rBottom)) values.rBottom = c.rBottom;
    if (Number.isFinite(c.rNotch)) values.rNotch = c.rNotch;
    if (ergo) {
      values.notchBottom = num(c.ergoOuter, ERGO_DEFAULTS.outer);
      values.notchTop = num(c.ergoInner, ERGO_DEFAULTS.inner);
      values.notchH = num(c.ergoD, ERGO_DEFAULTS.depth);
    }
    if (cut) {
      values.cornerSide = cut.side;
      values.cornerW = cut.w;
      values.cornerD = cut.d;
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
    // Front-edge parts (end USB charger, USB-C hub): only fx matters. Over
    // a corner cut the front edge is the cut's own edge.
    const frontY = (x) => cut && x > cut.x0 && x < cut.x1 ? cut.d : 0;
    const placeFront = (p, label, extra = {}) => {
      p = p || {};
      if (!has(p.fx)) { defaulted.push(label); return { ...extra }; }
      const x = Math.round(p.fx * L);
      return { ...extra, anchor: 'bottomLeft', insetX: x, insetY: frontY(x) };
    };

    // The site's "hook" ("подвес" on its drawing) is the HOOK 60 cm power-strip
    // tray: 60 cm body with two end brackets, centered on (fx, fy).
    const trays = (items.hook || []).map(h => place(h, 'лоток', { type: 'HOOK' }));
    const outletBlocks = (items.outlets || []).map(o => place(o, 'блок розеток', o.color ? { color: o.color } : {}));
    const phoneStands = (items.phone || []).map(o => place(o, 'паз под телефон'));
    const usbHubs = [];
    for (const h of items.hub || []) {
      const hubType = h.type || '2usb2c';
      if (HUB_VARIANTS[hubType]) usbHubs.push(placeFront(h, 'USB-хаб', { type: HUB_VARIANTS[hubType] }));
      else extras.push(`USB-hub «${hubType}»` + (has(h.fx) ? `, ${Math.round(h.fx * L)} мм от левого края` : ''));
    }
    /** @type {Instance[]} */
    const chargers = opts.wireless ? [place(pos.wireless, 'беспроводная зарядка')] : [];
    /** @type {Instance[]} */
    const usbChargers = opts.usb ? [placeFront(pos.usb, 'торцевая USB-зарядка')] : [];

    // PC holder: the configurator only says which side. The default
    // placement is the right-hand one; the left one is its mirror image
    // (mirror 'vertical' = across a vertical axis, see Geo.mirror).
    const pcHolders = [];
    if (opts.pcHanger) {
      pcHolders.push(c.hangerSide === 'left' ? { anchor: 'bottomLeft', mirror: 'vertical' } : { anchor: 'bottomRight' });
    }

    // ---- ERP-only extras: SST pult, drawers, things with no element yet ----
    // A manager can add a product to the table in ERP itself: it is then in
    // components / manual_features only, not in the configurator's state.
    const componentName = (x) => (x.product && x.product.name) || x.type || '';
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

    if (!usbHubs.length) {
      const hub = components.find(x => x.product && HUB_ARTICLES[x.product.article]);
      if (hub) usbHubs.push(placeFront(null, 'USB-хаб', { type: HUB_ARTICLES[hub.product.article] }));
    }
    if (!pcHolders.length && hasFeature(/^подвес для ПК$/i)) {
      pcHolders.push({ anchor: 'bottomRight' });
      defaulted.push('подвес для ПК');
    }

    // Light: neither the configurator nor ERP says where, so it always goes
    // to the default place. A manager's own entry has no variant, only a name.
    const lights = [];
    const LIGHT = /подсветк/i;
    const lightComp = components.find(x => LIGHT.test(x.type || ''));
    const lightNames = [
      ...(lightComp ? [lightComp.type, componentName(lightComp)] : []),
      ...featureNames.filter(n => LIGHT.test(n) && !OTHER_GOODS.test(n)),
    ];
    if (opts.light || lightNames.length) {
      const names = lightNames.join(' ');
      const type = LIGHT_VARIANTS[lightComp && lightComp.variant] || LIGHT_VARIANTS[opts.light && c.lightType]
        || (/RGB/i.test(names) ? 'rgb' : /LED/i.test(names) ? 'led' : null);
      if (!type) warnings.push('Тип подсветки в заказе не указан — поставлена LED.');
      lights.push({ type: type || 'led' });
      defaulted.push('подсветка');
    }
    // Its power supply always goes with it (a pocket, LED or RGB by the
    // light); a button only when the order names one: in the front edge.
    const lightPsus = lights.map(() => ({ anchor: 'right' }));
    const lightButtons = lights.length && /кнопк/i.test(lightNames.join(' ')) ? [{ type: 'edge', anchor: 'bottomLeft' }] : [];

    // Everything else that was ordered for the table goes to the list.
    // [what it is, is it on the drawing]
    const DRAWN = [
      [/подстолье/i, true], // handled above
      [/пульт\s*SST/i, true],
      [/ящик\s*610/i, true],
      [FREE_STANDING, true],
      [/беспроводная зарядка/i, chargers.length],
      [/торцевая зарядка/i, usbChargers.length],
      [/розет/i, outletBlocks.length],
      [/(лоток|подвес) для сетевого/i, trays.length],
      [/^подвес для ПК$/i, pcHolders.length],
      [LIGHT, lights.length],
      [/USB-?hub/i, (items.hub || []).length || usbHubs.length],
    ];
    const isDrawn = (name) => DRAWN.some(([re, drawn]) => re.test(name) && drawn);
    const addExtra = (name, article, qty) => extras.push(name + (article ? ` (${article})` : '') + (qty > 1 ? ` × ${qty}` : ''));
    for (const x of components) {
      // the type, not the product: they may differ (a "500mm" drawer sold as the 610 one)
      if (isDrawn(x.type || '')) continue;
      const product = x.product || {};
      addExtra(/ящик/i.test(x.type || '') ? x.type : componentName(x), product.article, num(x.qty_per_set, 1));
    }
    for (const m of (erp && erp.manualFeatures) || []) {
      if (!m.label || isDrawn(m.label) || components.some(x => x.type === m.label)) continue;
      addExtra(m.label, '', num(m.qty, 1));
    }
    for (const name of (erp && erp.itemNames) || []) {
      if (TABLE_EXTRA_LINE.test(name) && !OTHER_GOODS.test(name) && !isDrawn(name)) addExtra(name);
    }
    values.orderExtras = extras.join('\n');
    if (extras.length) warnings.push('Нет в редакторе, записано в «Нет на чертеже»: ' + extras.join('; ') + '.');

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
          phoneStands, trays, pullouts, pcHolders, cablePockets, lights, lightPsus, lightButtons,
        },
      },
      warnings,
    };
  }

  // ERP order card -> project: the table kit's config_raw through convert(),
  // plus the card's components, comments and the order number. An order with
  // several tables gives one project per table, numbered DSK1109-1,
  // DSK1109-2 (as their files are): pickTable(order number, labels) returns
  // the index of the one to load, or null to cancel (then this returns null).
  // Without pickTable it is the first.
  /** @param {any} order @param {{ pickTable?: (order: string, labels: string[]) => number | null }} [opts] */
  function convertErpOrder(order, { pickTable } = {}){
    const kits = order.items.filter(it => it && it.kit);
    if (!kits.length) {
      throw new Error(`В заказе ${order.number} нет конфигурации стола (старые заказы заведены в ERP только текстом).`);
    }
    let index = 0;
    if (kits.length > 1 && pickTable) {
      index = pickTable(order.number, kits.map(({ kit: k, quantity }) => {
        const cfg = k.configuration || {};
        return [cfg.size && cfg.size.text, cfg.wood && cfg.wood.label, cfg.shape && cfg.shape.label, quantity > 1 && `${quantity} шт.`]
          .filter(Boolean).join(', ') || k.table_name || 'стол';
      }));
      if (index === null) return null;
    }
    const { kit, quantity, line_id: lineId } = kits[index];
    if (!isConfigurator(kit.config_raw)) {
      throw new Error(`В заказе ${order.number} конфигурация стола в неизвестном формате.`);
    }
    const { project, warnings } = convert(kit.config_raw, {
      components: kit.components || [],
      manualFeatures: kit.manual_features || [],
      itemNames: order.items.filter(it => it && !it.kit).map(it => it.name || ''),
    });
    const { values } = project;
    values.orderNumber = order.number + (kits.length > 1 ? `-${index + 1}` : '');
    if (kits.length > 1) warnings.unshift(`Столов в заказе: ${kits.length}, загружен №${index + 1}. Остальные загрузите отдельно.`);
    if (quantity > 1) {
      const note = `Таких столов в заказе: ${quantity}`;
      values.orderExtras = [note, values.orderExtras].filter(Boolean).join('\n');
      warnings.unshift(note + '.');
    }
    const autoNote = /^Преобразовано из текстовой строки/;
    values.orderComment = [...new Set([
      order.comment,
      autoNote.test(kit.note || '') ? '' : kit.note,
      ...(order.production || []).filter(po => po.line_id === lineId).map(po => po.comment),
    ].map(cleanComment).filter(Boolean))].join('\n');
    return { project, warnings };
  }

  function base64ToText(b64){
    const s = b64.replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(s + '==='.slice((s.length + 3) % 4));
    const bytes = Uint8Array.from(bin, ch => ch.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  }

  // Returns { data, warnings } where data is ready for UI.applyProjectData,
  // or null if pickTable (see convertErpOrder) cancelled.
  /** @param {string} text @param {{ pickTable?: (order: string, labels: string[]) => number | null }} [opts] */
  function parseText(text, { pickTable } = {}){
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
      const converted = convertErpOrder(obj, { pickTable });
      return converted && { data: converted.project, warnings: converted.warnings };
    }
    if (isConfigurator(obj)) {
      const { project, warnings } = convert(obj);
      return { data: project, warnings };
    }
    throw new Error('Файл не похож ни на проект столешницы, ни на экспорт конфигуратора, ни на заказ из ERP.');
  }

  // Our underframe for an ERP frame article or product name ('RH60-BK' ->
  // 'Rival-Home'), null if unknown. Also used by the layout checks.
  function underframeForArticle(name){
    const hit = UNDERFRAME_BY_ARTICLE.find(([re]) => re.test(String(name || '')));
    return hit ? hit[1] : null;
  }

  return { parseText, convert, convertErpOrder, isConfigurator, isErpOrder, underframeForArticle };
})();
