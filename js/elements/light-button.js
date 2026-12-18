// Element data file: geometry and metadata only, one defineElement() call.
// Edit it in the geometry editor (geometry-editor/index.html) or by hand,
// keeping this layout: the editor rewrites the whole file on save.
// Format: js/elements/GUIDE.md, shapes: js/core/shapes.js.
defineElement({
  id: 'lightButton',
  paramsKey: 'lightButtons',
  defaultVariant: 'edge',
  notes: `Кнопка включения подсветки, посадочное место Ø10 глубиной 22 мм. От неё к выборке блока питания (js/elements/light-psu.js, с тем же номером или первой) автоматически идёт кабель-канал 4 мм: у кнопки он начинается на глубине половина толщины + 2 мм (17 мм на 30 мм, 22 мм на 40 мм) и поднимается до своих 4 мм с уклоном 1:5 (CABLE_CHANNEL_RAMP).`,
  variants: {
    edge: {
      sku: 'КН-Т',
      label: 'Кнопка в торце',
      supplierSku: '',
      supplierMark: '',
      notes: `Ставится на край, как торцевые USB: (0,0) — точка на краю, +Y — внутрь стола. Отверстие в торце сверлится отдельно, здесь нарисована только сама кнопка в нём (PHYSICAL, Ø10 × 22). Канал начинается в 15 мм от края.`,
      cableNode: { x: 0, y: 15, dir: { x: 0, y: 1 }, depth: 2, depthAnchor: 'center' },
      shapes: [
        { type: 'rect', name: 'кнопка', x: 0, y: 11, w: 10, h: 22, layer: 'PHYSICAL' },
      ],
    },
    bottom: {
      sku: 'КН-Н',
      label: 'Кнопка снизу',
      supplierSku: '',
      supplierMark: '',
      notes: `Посадочное место снизу столешницы (LIGHT_BUTTON_HOLE). (0,0) — центр. Канал начинается на краю посадочного места; сторона, с которой он выходит, выбирается в сторону выборки блока питания (cableNode поворачивается на 90/180/270°).`,
      cableNode: { x: 0, y: 5, dir: { x: 0, y: 1 }, depth: 2, depthAnchor: 'center' },
      shapes: [
        { type: 'circle', name: 'посадочное место', x: 0, y: 0, d: 10, layer: 'LIGHT_BUTTON_HOLE' },
      ],
    },
  },
});
