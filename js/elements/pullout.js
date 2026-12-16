// Element data file: geometry and metadata only, one defineElement() call.
// Edit it in the geometry editor (geometry-editor/index.html) or by hand,
// keeping this layout: the editor rewrites the whole file on save.
// Format: js/elements/GUIDE.md, shapes: js/core/shapes.js.
defineElement({
  id: 'pullout',
  paramsKey: 'pullouts',
  defaultVariant: 'drawer610',
  notes: `Выдвижная подставка: корпус и внутренняя рамка + 4 крепёжных отверстия. (0,0) — середина НИЖНЕГО края (не центр): отступ от нижнего края столешницы меряется до этого края.
При включённой эргономичной выемке отступ по умолчанию равен её высоте, на угловой столешнице над вырезом — глубине выреза (см. менеджер в js/ui/element-managers.js).`,
  variants: {
    standard: {
      sku: 'ВЫДВ-СТ',
      label: 'Выдвижная подставка',
      hidden: true,
      supplierSku: '',
      supplierMark: '',
      shapes: [
        { type: 'rect', x: 0, y: 140.5, w: 485, h: 281, layer: 'PHYSICAL' },
        { type: 'rect', x: 0, y: 140.5, w: 525, h: 281, layer: 'PHYSICAL' },
        { type: 'hole', x: -255, y: 71, kind: 'B' },
        { type: 'hole', x: -255, y: 191, kind: 'B' },
        { type: 'hole', x: 255, y: 191, kind: 'B' },
        { type: 'hole', x: 255, y: 71, kind: 'B' },
      ],
    },
    drawer: {
      sku: 'ВЫДВ-786',
      label: 'Выдвижной ящик',
      supplierSku: '',
      supplierMark: '',
      shapes: [
        { type: 'rect', x: 0, y: 132.5, w: 730, h: 265, layer: 'PHYSICAL' },
        { type: 'rect', x: 0, y: 132.5, w: 786, h: 265, layer: 'PHYSICAL' },
        { type: 'hole', x: -383, y: 75, kind: 'B' },
        { type: 'hole', x: -383, y: 225, kind: 'B' },
        { type: 'hole', x: 383, y: 225, kind: 'B' },
        { type: 'hole', x: 383, y: 75, kind: 'B' },
      ],
    },
    drawer610: {
      sku: 'FT-DB0B4',
      label: 'Выдвижной ящик 610мм',
      supplierSku: '',
      supplierMark: '',
      shapes: [
        { type: 'rect', x: 0, y: 126, w: 530, h: 252, layer: 'PHYSICAL' },
        { type: 'rect', x: 0, y: 126, w: 605, h: 252, layer: 'PHYSICAL' },
        { type: 'hole', x: -292.5, y: 62, kind: 'B' },
        { type: 'hole', x: -292.5, y: 142, kind: 'B' },
        { type: 'hole', x: -292.5, y: 222, kind: 'B' },
        { type: 'hole', x: 292.5, y: 222, kind: 'B' },
        { type: 'hole', x: 292.5, y: 142, kind: 'B' },
        { type: 'hole', x: 292.5, y: 62, kind: 'B' },
      ],
    },
    fh500: {
      sku: 'FH500',
      label: 'FUNKY HOUSE, выдвижной ящик 500мм',
      supplierSku: '5025',
      supplierMark: 'Выдвижной ящик под стол, металлический 500 мм',
      shapes: [
        { type: 'rect', x: 0, y: 141.5, w: 510, h: 247, layer: 'PHYSICAL' },
        { type: 'rect', x: 0, y: 132.5, w: 555, h: 265, layer: 'PHYSICAL' },
        { type: 'hole', x: -243.5, y: 48, kind: 'B' },
        { type: 'hole', x: -243.5, y: 233, kind: 'B' },
        { type: 'hole', x: 243.5, y: 233, kind: 'B' },
        { type: 'hole', x: 243.5, y: 48, kind: 'B' },
      ],
    },
  },
});
