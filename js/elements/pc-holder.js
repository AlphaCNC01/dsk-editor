// Element data file: geometry and metadata only, one defineElement() call.
// Edit it in the geometry editor (geometry-editor/index.html) or by hand,
// keeping this layout: the editor rewrites the whole file on save.
// Format: js/elements/GUIDE.md, shapes: js/core/shapes.js.
defineElement({
  id: 'pcHolder',
  paramsKey: 'pcHolders',
  defaultVariant: 'ftC5094',
  notes: `Подвес для системного блока: два С-образных кронштейна из стальной полосы 20 мм, крепятся к низу столешницы шурупами. Ничего не фрезеруется: контуры нужны, чтобы видеть, где висит подвес (PHYSICAL) и системный блок (PHYSICAL_BELOW: к столешнице не прилегает).
(0,0) — на линии лицевой панели системного блока, по X — наружная грань стоек подвеса: отступ Y — насколько лицевая панель утоплена от переднего края. Кронштейн в плане: полка 225 мм (до внутренней грани стойки) + стойка 25 мм = 250 мм; высота в свету 517 мм на плане не видна.
Параметры экземпляра: глубина системного блока растёт назад (лицевая панель на месте, кронштейны остаются симметричны его центру); расстояние между кронштейнами (по центрам) раздвигает их симметрично от центра блока; ширина блока — от его центра (середина полки).`,
  params: [
    { key: 'spacing', label: 'Между кронштейнами (по центрам)', default: 400, min: 100, drives: [{ shape: 'передняя полка', field: 'y', k: -0.5 }, { shape: 'передняя стойка', field: 'y', k: -0.5 }, { shape: 'задняя полка', field: 'y', k: 0.5 }, { shape: 'задняя стойка', field: 'y', k: 0.5 }] },
    { key: 'pcWidth', label: 'Ширина системного блока', default: 215, min: 50, drives: [{ shape: 'системный блок', field: 'w' }] },
    { key: 'pcDepth', label: 'Глубина системного блока', default: 450, min: 50, drives: [{ shape: 'системный блок', field: 'h' }, { shape: 'системный блок', field: 'y', k: 0.5 }, { shape: 'передняя полка', field: 'y', k: 0.5 }, { shape: 'передняя стойка', field: 'y', k: 0.5 }, { shape: 'задняя полка', field: 'y', k: 0.5 }, { shape: 'задняя стойка', field: 'y', k: 0.5 }] },
  ],
  variants: {
    ftC5094: {
      sku: 'FT-C5094',
      label: 'Подвес для ПК',
      supplierSku: '',
      supplierMark: '',
      notes: `Размеры по фото товара и эскизу (25 см по полке, 225 мм в свету, 517 мм по высоте, полоса 20 мм), подвес в руках не проверен. Поставщик не найден. Системный блок по умолчанию — типичный mid tower 215×450 мм (высота ~480 мм, в 517 мм в свету помещается).`,
      shapes: [
        { type: 'rect', name: 'системный блок', x: -137.5, y: 225, w: 215, h: 450, layer: 'PHYSICAL_BELOW' },
        { type: 'rect', name: 'передняя полка', x: -137.5, y: 25, w: 225, h: 20, layer: 'PHYSICAL' },
        { type: 'rect', name: 'передняя стойка', x: -12.5, y: 25, w: 25, h: 20, layer: 'PHYSICAL' },
        { type: 'rect', name: 'задняя полка', x: -137.5, y: 425, w: 225, h: 20, layer: 'PHYSICAL' },
        { type: 'rect', name: 'задняя стойка', x: -12.5, y: 425, w: 25, h: 20, layer: 'PHYSICAL' },
      ],
    },
  },
});
