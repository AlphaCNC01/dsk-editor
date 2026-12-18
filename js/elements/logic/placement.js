// ============================================================================
// Placement — where every element goes when its fields are left blank, and
// what a new one starts with. One rule per list of the project (`pults`,
// `chargers`, ...), used by the form (placeholders, "+ Добавить"), by
// Project.params and so by everything drawn. No DOM.
//
// A rule: {
//   defaults:     { type?, anchor, insetX, insetY, ... } of a new instance;
//                 insetX / insetY may be functions (inst, p, index) => mm,
//                 worked out every time while the field is blank
//   typeDefaults: { <type>: { anchor, insetX, insetY } } over `defaults`
//   paramDefaults:{ <param>: value or function } over the element's own
//   dimensionsDefault: dimension lines on for a new instance (true)
//   resolved:     (item, p, index) => item, last touch on a resolved one
// }
// An element without a rule here takes `ui.defaults` from its data file.
// Rules are resolved in the order of keys(): a rule may read the lists
// before its own from `p` (the small pocket follows the tray, the light
// avoids everything, its power supply follows the light).
// ============================================================================
const Placement = (() => {
  const boundsOf = (p) => ({ minX: 0, minY: 0, maxX: p.W, maxY: p.H });
  const valueOf = (v, inst, p, index) => typeof v === 'function' ? v(inst, p, index) : v;

  // Default insetY of a part that sits on the front edge (pults, end USB
  // chargers, hubs, ...): where that edge is at the part's x — 0, or the
  // cut's depth over a corner tabletop's cut (tabletopFrontY in
  // tabletop.js) — plus `extra`. insetX is the instance's own or its
  // default. Anchors on the back edge or the sides just get `extra`.
  function frontInsetY(insetXDefault, extra = 0){
    return (inst, p) => {
      const anchor = inst.anchor || 'bottomRight';
      if (!/^bottom/.test(anchor)) return extra;
      const insetX = inst.insetX != null ? inst.insetX : valueOf(insetXDefault, inst, p);
      return tabletopFrontY(p, Elements.resolveInset(anchor, insetX, 0, boundsOf(p)).x) + extra;
    };
  }

  // The underframe's inset on the side the part is anchored to (parts with
  // a centred anchor: the plain inset).
  const frameInset = (inst, p, anchor = inst.anchor || 'bottomRight') =>
    /left$/i.test(anchor) ? underframeSideInset(p, 'left')
      : /right$/i.test(anchor) ? underframeSideInset(p, 'right') : (p.underframeInsetH || 0);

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

  // Pults: at the underframe's legs.
  const pultInsetX = (inst, p) => frameInset(inst, p) + (inst.type === 'embeddedUsb' || inst.type === 'jetDeskEmbedded' ? 120 : 110);
  // End-mounted USB chargers and hubs, the light's button.
  const endPartInsetX = (inst, p) => frameInset(inst, p) + 220;
  // PC holder: hangs under the tabletop just inside the underframe's leg.
  // Its (0,0) is on the PC's front face, level with the holder's outer side,
  // so insetY is how far the PC's front sits back from the front edge and
  // insetX clears the leg's top rail by a small gap.
  const RAIL_GAP = 5;
  const pcHolderInsetX = (inst, p) => Math.round(frameInset(inst, p) + underframeRailWidth(p.underframeType) + RAIL_GAP);

  // Light: an 18 mm profile along the tabletop, right behind the
  // underframe's beams. Its default length and place follow everything else
  // on the tabletop, so it comes after all the other lists.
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
    const x = inst.insetX != null ? Elements.resolveInset(inst.anchor, inst.insetX, 0, boundsOf(p)).x : p.W / 2;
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
  const lightInset = (axis) => (inst, p) => Elements.insetsForPoint(inst.anchor, lightCenter(inst, p), boundsOf(p))[axis];

  // The light's power supply pocket (js/elements/light-psu.js) has no type
  // of its own: it follows the light with the same number (or the first
  // one), LED or RGB with the controller. By default in the middle of the
  // depth at the right edge, its near side 50 mm in from the leg's top rail.
  const PSU_FROM_RAIL = 50;
  function lightTypeFor(p, index){
    const lights = p.lights || [];
    const light = lights[index] || lights[0];
    return light && Elements.def('lightPsu').variants[light.type] ? light.type : 'led';
  }
  function psuInsetX(inst, p, index){
    const pocket = Elements.def('lightPsu').variants[lightTypeFor(p, index)].shapes.find(s => s.name === 'выборка');
    return Math.round(frameInset(inst, p, inst.anchor || 'right') + underframeRailWidth(p.underframeType) + PSU_FROM_RAIL + pocket.w / 2);
  }

  /** @typedef {{ defaults: any, typeDefaults?: any, paramDefaults?: any, dimensionsDefault?: boolean, choices?: any[], plain?: boolean, resolved?: (item: Instance, p: Params, index: number) => Instance }} Rule */

  // Ahead of the elements placed by their data files' `ui.defaults`.
  /** @type {Record<string, Rule>} */
  const RULES = {
    // Cutouts in the back edge, part of the tabletop's outline: no anchor,
    // a centre offset along the edge; nothing is ever left to work out.
    topNotches: { plain: true, defaults: { type: 'tslot', width: 300, offset: 0, r: 5 } },
    pults: { defaults: { type: 'standard', anchor: 'bottomRight', insetX: pultInsetX, insetY: frontInsetY(pultInsetX) } },
    chargers: { defaults: { anchor: 'topRight', insetX: 225, insetY: 200 } },
    trays: { defaults: { type: 'HOOK', anchor: 'top', insetX: 0, insetY: 115 }, dimensionsDefault: false },
    // Pull-out: under the ergo notch, or at the front edge without one.
    pullouts: {
      defaults: {
        anchor: 'bottom',
        insetX: (inst, p) => (p.notchOn ? p.notchShift : 0),
        insetY: (inst, p) => (p.notchOn ? p.notchH : frontInsetY(0)(inst, p)),
      },
      dimensionsDefault: false,
    },
    usbChargers: { defaults: { anchor: 'bottomRight', insetX: endPartInsetX, insetY: frontInsetY(endPartInsetX) } },
    usbHubs: { defaults: { anchor: 'bottomRight', insetX: endPartInsetX, insetY: frontInsetY(endPartInsetX) } },
    pcHolders: { defaults: { anchor: 'bottomRight', insetX: pcHolderInsetX, insetY: frontInsetY(pcHolderInsetX, 50) } },
    // Cable pockets: the big one by the pult's leg, the small one next to
    // the first tray.
    cablePockets: {
      defaults: { type: 'big' },
      typeDefaults: {
        big: {
          anchor: 'right',
          insetX: (inst, p) => p.underframeType === '60' ? frameInset(inst, p, inst.anchor || 'right') + 320
            : p.underframeType === '70' ? frameInset(inst, p, inst.anchor || 'right') + 350 : 400,
          insetY: (inst, p) => p.underframeInsetV + underframeBaseY(p) / 2,
        },
        small: {
          anchor: 'top',
          insetX: (inst, p) => {
            const tray = p.trays && p.trays[0], beside = { HOOK: 250, 60: 250, 80: 400 };
            return tray && beside[tray.type] ? (tray.insetX || 0) + beside[tray.type] : 250;
          },
          insetY: (inst, p) => {
            const tray = p.trays && p.trays[0];
            return !tray || !tray.type || tray.type === 'none' ? 115 : tray.insetY || 0;
          },
        },
      },
      dimensionsDefault: false,
    },
  };
  // After them.
  /** @type {Record<string, Rule>} */
  const LAST_RULES = {
    lights: {
      defaults: { anchor: 'top', insetX: lightInset('insetX'), insetY: lightInset('insetY') },
      paramDefaults: { length: (inst, p) => lightLength(p) },
    },
    lightPsus: {
      defaults: { anchor: 'right', insetX: psuInsetX, insetY: 0 },
      dimensionsDefault: false,
      resolved: (item, p, index) => ({ ...item, type: lightTypeFor(p, index) }),
    },
    // Button: on the front edge at the left leg (the end USB parts default
    // to the right one); set into the underside, 40 mm in from the edge.
    lightButtons: {
      defaults: {
        anchor: 'bottomLeft', insetX: endPartInsetX,
        insetY: (inst, p) => frontInsetY(endPartInsetX, inst.type === 'bottom' ? 40 : 0)(inst, p),
      },
    },
  };

  /** @type {Map<string, Rule>} */
  let rules = null; // built on first use, when every element file is loaded
  function all(){
    if (rules) return rules;
    rules = new Map(Object.entries(RULES));
    for (const def of Elements.allDefs()) {
      if (!def.paramsKey || rules.has(def.paramsKey) || LAST_RULES[def.paramsKey]) continue;
      const ui = def.ui || {};
      rules.set(def.paramsKey, { defaults: ui.defaults || {}, dimensionsDefault: ui.dimensionsDefault, choices: ui.choices });
    }
    for (const [key, rule] of Object.entries(LAST_RULES)) rules.set(key, rule);
    return rules;
  }
  const keys = () => [...all().keys()];
  const elementOf = (key) => Elements.all().find(e => e.paramsKey === key);

  function defaultsFor(key, type){
    const rule = all().get(key);
    return { ...rule.defaults, ...((rule.typeDefaults || {})[type] || {}) };
  }

  // A new instance's starting fields; insets stay blank, to be worked out.
  /** @param {string} key @returns {Instance} */
  function newItem(key){
    const rule = all().get(key);
    if (rule.plain) return { ...rule.defaults };
    const element = elementOf(key), variants = (element && element.VARIANTS) || {};
    const typed = Object.keys(variants).length > 1;
    const type = rule.defaults.type !== undefined ? rule.defaults.type : typed ? element.defaultVariant : undefined;
    const engraved = Object.values(variants).some(v => (v.parts || []).some(part => part.layer === 'ENGRAVING'));
    return {
      rotation: 0, mirror: 'none',
      ...(element && element.pocketLayers && element.pocketLayers.length ? { pocketRotation: 0 } : {}),
      ...(engraved ? { engraving: true } : {}),
      ...Object.fromEntries((rule.choices || []).map(c => [c.key, ''])),
      ...defaultsFor(key, type),
      ...(type !== undefined ? { type } : {}),
      insetX: null, insetY: null,
    };
  }
  // Items of a file, with the fields they lack.
  const complete = (key, items) => (items || []).map(it => ({ ...newItem(key), ...it }));

  // What each field that may be left blank stands for, not worked out yet:
  // { insetX, insetY, <params> } of values or functions.
  function rawBlanks(key, type){
    const rule = all().get(key), element = elementOf(key), d = defaultsFor(key, type);
    const out = { insetX: d.insetX, insetY: d.insetY };
    for (const prm of (element && element.params) || []) out[prm.key] = (rule.paramDefaults || {})[prm.key] ?? prm.default;
    return out;
  }
  // The same, worked out for one instance: the form's placeholders.
  const blanks = (key, inst, p, index) => Object.fromEntries(Object.entries(rawBlanks(key, inst.type))
    .map(([field, v]) => [field, valueOf(v, inst, p, index)]));

  // The list with every blank worked out against `p`.
  /** @param {string} key @param {Instance[]} items @param {Params} p @returns {Instance[]} */
  function resolve(key, items, p){
    const rule = all().get(key);
    if (rule.plain) return items;
    return items.map((it, index) => {
      const out = { ...it };
      for (const [field, v] of Object.entries(rawBlanks(key, it.type))) if (out[field] == null) out[field] = valueOf(v, it, p, index);
      return rule.resolved ? rule.resolved(out, p, index) : out;
    });
  }

  return {
    keys, newItem, complete, blanks, resolve,
    anchorFor: (key, type) => defaultsFor(key, type).anchor,
    dimensionsDefault: (key) => all().get(key).dimensionsDefault !== false,
  };
})();
