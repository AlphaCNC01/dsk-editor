// Element data file: geometry and metadata only, one defineElement() call.
// Edit it in the geometry editor (geometry-editor/index.html) or by hand,
// keeping this layout: the editor rewrites the whole file on save.
// Format: js/elements/GUIDE.md, shapes: js/core/shapes.js.
defineElement({
  id: 'phoneStand',
  paramsKey: 'phoneStands',
  defaultVariant: 'standard',
  notes: `Подставка для телефона: один контур, отверстий нет.`,
  ui: { label: 'Подставки для телефона', addLabel: 'Добавить подставку', defaults: { anchor: 'topRight', insetX: 225, insetY: 105 }, dimensionsDefault: false },
  variants: {
    standard: {
      sku: 'ПОДСТ-ТЛФ',
      label: 'Подставка для телефона',
      supplierSku: '',
      supplierMark: '',
      shapes: [
        { type: 'rect', x: 0, y: 0, w: 250, h: 11, layer: 'PHONESTAND' },
      ],
    },
  },
});
