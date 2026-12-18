// Element data file: geometry and metadata only, one defineElement() call.
// Edit it in the geometry editor (geometry-editor/index.html) or by hand,
// keeping this layout: the editor rewrites the whole file on save.
// Format: js/elements/GUIDE.md, shapes: js/core/shapes.js.
defineElement({
  id: 'light',
  paramsKey: 'lights',
  defaultVariant: 'led',
  notes: `Подсветка снизу столешницы: лента в алюминиевом профиле. Профиль шириной 18 мм (PHYSICAL) садится в жёлоб 15,5×6 мм (LIGHT_GROOVE) на всю длину профиля, как в программе DSK1159. (0,0) — центр профиля.
Длина — параметр экземпляра; в редакторе длина и положение по умолчанию считаются от размеров стола, подстолья и лотка (js/elements/logic/placement.js).
Блок питания (и контроллер RGB) — отдельный элемент, выборка lightPsu (js/elements/light-psu.js), кнопка — lightButton (js/elements/light-button.js). От профиля к выборке с тем же номером (или первой) сам прокладывается кабель-канал: от конца жёлоба, ближнего к выборке; LED 4×4, RGB 5,5×5,5.
Кабель-каналы проходят под жёлобом (флаг channelCrossing у слоя LIGHT_GROOVE): там канал углубляется на глубину жёлоба с пологим спуском и подъёмом (CABLE_CHANNEL_DIP, js/elements/logic/cable-channels.js).`,
  params: [
    { key: 'length', label: 'Длина профиля', default: 1100, min: 50, dimension: true, drives: [{ shape: 'профиль', field: 'w' }, { shape: 'жёлоб', field: 'w' }] },
  ],
  variants: {
    led: {
      sku: 'FT-7AC33',
      label: 'Подсветка LED',
      supplierSku: '',
      supplierMark: '',
      callout: 'LED',
      shapes: [
        { type: 'rect', name: 'профиль', x: 0, y: 0, w: 1100, h: 18, layer: 'PHYSICAL' },
        { type: 'rect', name: 'жёлоб', x: 0, y: 0, w: 1100, h: 15.5, layer: 'LIGHT_GROOVE' },
      ],
    },
    rgb: {
      sku: 'FT-439BE',
      label: 'Подсветка RGB',
      supplierSku: '',
      supplierMark: '',
      callout: 'RGB',
      shapes: [
        { type: 'rect', name: 'профиль', x: 0, y: 0, w: 1100, h: 18, layer: 'PHYSICAL' },
        { type: 'rect', name: 'жёлоб', x: 0, y: 0, w: 1100, h: 15.5, layer: 'LIGHT_GROOVE' },
      ],
    },
  },
});
