// Element data file: geometry and metadata only, one defineElement() call.
// Edit it in the geometry editor (geometry-editor/index.html) or by hand,
// keeping this layout: the editor rewrites the whole file on save.
// Format: js/elements/GUIDE.md, shapes: js/core/shapes.js.
defineElement({
  id: 'tray',
  paramsKey: 'trays',
  defaultVariant: 'HOOK',
  notes: `Лоток для сетевого фильтра: две скобы-подвеса (PHYSICAL, прикручены к столешнице) + корпус, который висит на них и к столешнице не прилегает (PHYSICAL_BELOW), и 4 крепёжных отверстия.
HOOK — текущий лоток 60 см (по умолчанию), '60' — старый, оставлен, чтобы старые проекты открывались без изменений, '80' — 80 см.`,
  variants: {
    '60': {
      sku: 'ЛОТ-60',
      label: 'Лоток 60 см (старый)',
      hidden: true,
      supplierSku: '',
      supplierMark: '',
      shapes: [
        { type: 'rect', x: 181.5, y: 0, w: 20, h: 130, layer: 'PHYSICAL' },
        { type: 'rect', x: -181.5, y: 0, w: 20, h: 130, layer: 'PHYSICAL' },
        { type: 'rect', x: 0, y: 0, w: 600, h: 95, layer: 'PHYSICAL_BELOW' },
        { type: 'hole', x: -181.5, y: 42.5, kind: 'B' },
        { type: 'hole', x: -181.5, y: -42.5, kind: 'B' },
        { type: 'hole', x: 181.5, y: 42.5, kind: 'B' },
        { type: 'hole', x: 181.5, y: -42.5, kind: 'B' },
      ],
    },
    '80': {
      sku: 'ЛОТ-80',
      label: 'Лоток 80 см',
      hidden: true,
      supplierSku: '',
      supplierMark: '',
      shapes: [
        { type: 'rect', x: 340, y: 0, w: 20, h: 130, layer: 'PHYSICAL' },
        { type: 'rect', x: -340, y: 0, w: 20, h: 130, layer: 'PHYSICAL' },
        { type: 'rect', x: 0, y: 0, w: 800, h: 95, layer: 'PHYSICAL_BELOW' },
        { type: 'hole', x: -340, y: -31.5, kind: 'B' },
        { type: 'hole', x: -340, y: 31.5, kind: 'B' },
        { type: 'hole', x: 340, y: -31.5, kind: 'B' },
        { type: 'hole', x: 340, y: 31.5, kind: 'B' },
      ],
    },
    HOOK: {
      sku: 'HOOK',
      label: 'Лоток 60 см',
      supplierSku: '',
      supplierMark: '',
      shapes: [
        { type: 'rect', x: 212.5, y: 0, w: 25, h: 138, layer: 'PHYSICAL' },
        { type: 'rect', x: -212.5, y: 0, w: 25, h: 138, layer: 'PHYSICAL' },
        { type: 'rect', x: 0, y: 0, w: 600, h: 132, layer: 'PHYSICAL_BELOW' },
        { type: 'hole', x: -212.5, y: 30, kind: 'B' },
        { type: 'hole', x: -212.5, y: -30, kind: 'B' },
        { type: 'hole', x: 212.5, y: 30, kind: 'B' },
        { type: 'hole', x: 212.5, y: -30, kind: 'B' },
      ],
    },
  },
});
