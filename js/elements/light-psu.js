// Element data file: geometry and metadata only, one defineElement() call.
// Edit it in the geometry editor (geometry-editor/index.html) or by hand,
// keeping this layout: the editor rewrites the whole file on save.
// Format: js/elements/GUIDE.md, shapes: js/core/shapes.js.
defineElement({
  id: 'lightPsu',
  paramsKey: 'lightPsus',
  defaultVariant: 'led',
  notes: `Выборка под блок питания подсветки (у RGB — ещё и под контроллер), с запасом под провода, глубина 20 мм снизу (LIGHT_PSU_POCKET), R5. (0,0) — центр выборки, длинная сторона вдоль глубины стола.
Блок питания 162×30×20 без ушей, 180×30×20 с ушами (нарисован с ушами); контроллер RGB 56×17×12 без проводов.
Вариант не выбирается: он берётся от подсветки с тем же номером (или от первой), см. js/elements/logic/placement.js. К выборке автоматически идут кабель-каналы от профиля подсветки и от кнопки (js/elements/logic/cable-channels.js): канал заканчивается на середине любой стороны «выборки».`,
  variants: {
    led: {
      sku: 'БП-LED',
      label: 'Блок питания LED',
      supplierSku: '',
      supplierMark: '',
      shapes: [
        { type: 'rect', name: 'выборка', x: 0, y: 0, w: 45, h: 200, r: 5, layer: 'LIGHT_PSU_POCKET' },
        { type: 'rect', name: 'блок питания', x: 0, y: 0, w: 30, h: 180, layer: 'PHYSICAL' },
      ],
    },
    rgb: {
      sku: 'БП-RGB',
      label: 'Блок питания и контроллер RGB',
      supplierSku: '',
      supplierMark: '',
      shapes: [
        { type: 'rect', name: 'выборка', x: 0, y: 0, w: 75, h: 200, r: 5, layer: 'LIGHT_PSU_POCKET' },
        { type: 'rect', name: 'блок питания', x: -17.5, y: 0, w: 30, h: 180, layer: 'PHYSICAL' },
        { type: 'rect', name: 'контроллер', x: 16, y: 0, w: 17, h: 56, layer: 'PHYSICAL' },
      ],
    },
  },
});
