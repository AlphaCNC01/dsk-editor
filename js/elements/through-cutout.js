// Element data file: geometry and metadata only, one defineElement() call.
// Edit it in the geometry editor (geometry-editor/index.html) or by hand,
// keeping this layout: the editor rewrites the whole file on save.
// Format: js/elements/GUIDE.md, shapes: js/core/shapes.js.
defineElement({
  id: 'throughCutout',
  paramsKey: 'throughCutouts',
  defaultVariant: 'circle',
  notes: `Сквозной вырез в столешнице произвольного размера: круглый или прямоугольный. Покупной детали нет — размеры задаются в каждом вырезе (параметры экземпляра), (0,0) — центр выреза. Фрезеруется насквозь по контуру изнутри (слой CUTOUT, как вырез под блок розеток). У прямоугольного с радиусом 0 внутренние углы остаются радиусом фрезы.`,
  params: [
    { key: 'diameter', label: 'Диаметр', default: 80, min: 1, dimension: true, variants: ['circle'], drives: [{ shape: 'круг', field: 'd' }] },
    { key: 'width', label: 'Ширина', default: 200, min: 1, dimension: true, variants: ['rect'], drives: [{ shape: 'прямоугольник', field: 'w' }] },
    { key: 'height', label: 'Глубина', default: 100, min: 1, dimension: true, variants: ['rect'], drives: [{ shape: 'прямоугольник', field: 'h' }] },
    { key: 'radius', label: 'Радиус углов', default: 0, min: 0, variants: ['rect'], drives: [{ shape: 'прямоугольник', field: 'r' }] },
  ],
  ui: { label: 'Сквозные вырезы', addLabel: 'Добавить вырез', defaults: { anchor: 'center', insetX: 0, insetY: 0 } },
  variants: {
    circle: {
      sku: '',
      label: 'Круглый вырез',
      supplierSku: '',
      supplierMark: '',
      shapes: [
        { type: 'circle', name: 'круг', x: 0, y: 0, d: 80, layer: 'CUTOUT' },
      ],
    },
    rect: {
      sku: '',
      label: 'Прямоугольный вырез',
      supplierSku: '',
      supplierMark: '',
      shapes: [
        { type: 'rect', name: 'прямоугольник', x: 0, y: 0, w: 200, h: 100, r: 0, layer: 'CUTOUT' },
      ],
    },
  },
});
