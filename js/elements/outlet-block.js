// Element data file: geometry and metadata only, one defineElement() call.
// Edit it in the geometry editor (geometry-editor/index.html) or by hand,
// keeping this layout: the editor rewrites the whole file on save.
// Format: js/elements/GUIDE.md, shapes: js/core/shapes.js.
defineElement({
  id: 'outletBlock',
  paramsKey: 'outletBlocks',
  defaultVariant: 'standard',
  notes: `Блок розеток. Данные из ArtCAM SVG. Внешний контур — видимая верхняя панель (свой слой OUTLET_BLOCK_TOP, чтобы превью могло заливать только её), внутренний — вырез, в который ставится блок.`,
  ui: { label: 'Блоки розеток', addLabel: 'Добавить блок розеток', defaults: { anchor: 'topLeft', insetX: 300, insetY: 115 }, choices: [{ key: 'color', label: 'Цвет', options: [{ value: 'black', text: 'Черный' }, { value: 'white', text: 'Белый' }] }] },
  variants: {
    standard: {
      sku: 'Block',
      label: 'Блок розеток 220В+USB+Type-C',
      supplierSku: '',
      supplierMark: '',
      shapes: [
        { type: 'rect', x: 0, y: 0, w: 267, h: 120, layer: 'OUTLET_BLOCK_TOP' },
        { type: 'rect', x: 0, y: 0, w: 235, h: 111, layer: 'CUTOUT' },
      ],
    },
  },
});
