// Element data file: geometry and metadata only, one defineElement() call.
// Edit it in the geometry editor (geometry-editor/index.html) or by hand,
// keeping this layout: the editor rewrites the whole file on save.
// Format: js/elements/GUIDE.md, shapes: js/core/shapes.js.
defineElement({
  id: 'pult',
  paramsKey: 'pults',
  defaultVariant: 'standard',
  notes: `Пульты управления подстольем. (0,0) — точка на краю столешницы: у пультов с выступающей частью эта часть лежит ниже y=0 (за краем).
Сенсорный, SST — трассировка ArtCAM SVG; у SST серый прямоугольник-ориентир из исходника не перенесён (это не геометрия фрезеровки).
Пара пультов слева+справа — это два экземпляра в приложении, вариант описывает один.`,
  variants: {
    standard: {
      sku: 'ST',
      label: 'Пульт ST',
      supplierSku: '',
      supplierMark: '',
      shapes: [
        { type: 'rect', x: 0, y: 20, w: 110, h: 40, layer: 'PHYSICAL' },
        { type: 'rect', x: 0, y: -10, w: 120, h: 20, layer: 'PHYSICAL' },
        { type: 'hole', x: -46, y: 25, kind: 'B' },
        { type: 'hole', x: 46, y: 25, kind: 'B' },
      ],
    },
    sensor: {
      sku: 'сенсорный',
      label: 'Сенсорный пульт',
      hidden: true,
      supplierSku: '',
      supplierMark: '',
      shapes: [
        { type: 'hole', x: -30.8, y: 33.7, kind: 'B' },
        { type: 'hole', x: 30.8, y: 33.7, kind: 'B' },
        { type: 'path', layer: 'PHYSICAL', verts: [
          { x: -37, y: 58.4, bulge: 0 },
          { x: -37, y: 0, bulge: 0 },
          { x: 37, y: 0, bulge: 0 },
          { x: 37, y: 58.4, bulge: 0.414214 },
          { x: 32, y: 63.4, bulge: 0 },
          { x: -32, y: 63.4, bulge: 0.414214 },
        ] },
        { type: 'path', layer: 'PHYSICAL', verts: [
          { x: -37, y: 0, bulge: 0 },
          { x: -37, y: -20.9, bulge: 0.414214 },
          { x: -22, y: -35.9, bulge: 0 },
          { x: 22, y: -35.9, bulge: 0.414214 },
          { x: 37, y: -20.9, bulge: 0 },
          { x: 37, y: 0, bulge: 0 },
        ] },
      ],
    },
    embeddedUsb: {
      sku: 'SST',
      label: 'Встроенный пульт SST',
      supplierSku: '',
      supplierMark: '',
      notes: `cableNode — верх выступа на контуре выемки (между вершинами (-23,51) и (-31,51)), выход вверх (+Y): отсюда кабель-канал идёт к ближайшей кабельной выемке.`,
      cableNode: { x: -27, y: 51, dir: { x: 0, y: 1 } },
      shapes: [
        { type: 'path', layer: 'EMBEDED_USB_POCKET', verts: [
          { x: -36, y: 41, bulge: -0.414214 },
          { x: -41, y: 36, bulge: 0 },
          { x: -76.5, y: 36, bulge: 0.414214 },
          { x: -80.5, y: 32, bulge: 0 },
          { x: -80.5, y: 22, bulge: 0.414214 },
          { x: -76.5, y: 18, bulge: 0 },
          { x: 76.5, y: 18, bulge: 0.414214 },
          { x: 80.5, y: 22, bulge: 0 },
          { x: 80.5, y: 32, bulge: 0.414214 },
          { x: 76.5, y: 36, bulge: 0 },
          { x: -13, y: 36, bulge: -0.414214 },
          { x: -18, y: 41, bulge: 0 },
          { x: -18, y: 46, bulge: 0.414214 },
          { x: -23, y: 51, bulge: 0 },
          { x: -31, y: 51, bulge: 0.414214 },
          { x: -36, y: 46, bulge: 0 },
        ] },
        { type: 'rect', x: 0, y: 17, w: 158, h: 34, layer: 'PHYSICAL' },
      ],
    },
    jetDeskEmbedded: {
      sku: 'JetDesk',
      label: 'Врезной пульт JetDesk',
      hidden: true,
      supplierSku: '',
      supplierMark: '',
      notes: `Замена встроенного пульта SST (SST закончились). Геометрия из заказа JDK1471701200 (архив JDK, экспорт ArtCAM + тыльная ф8х42.tap), столешница 40 мм.
Пульт врезается в торец: выборку под его корпус в торце делают вручную, в редакторе только контур пульта (ориентир, на 1 мм за краем).
Ниша 132×132 R20 с нижней стороны — для подключения кабелей к пульту, дно в 7.5 мм от лица. Пазы 8.85×8.05 — под гайки, за которые держится пульт: до 3 мм от лица; их положение относительно пульта и ниши не меняется.
cableNodes — три кабеля из ниши: обычные кабель-каналы к выбранной цели (в заказе — карман 140×130×20). Точки — где выходили каналы в заказе, на задней стенке ниши, выход назад (+Y); их расстановка выбрана так, чтобы кабели не заламывались. В заказе пульт слева; точки отражены для правого пульта (по умолчанию), левый — якорь слева + «Отразить» по вертикали.
Скрыт (2026-12-18): автоматические каналы идут не так, как в заказе (изгибы 45°, обход кармана, ширина 5.5 вместо 6.5) — доделать.`,
      cableNodes: [{ x: -11.22, y: 147, dir: { x: 0, y: 1 } }, { x: 4.78, y: 147, dir: { x: 0, y: 1 } }, { x: 25.78, y: 147, dir: { x: 0, y: 1 } }],
      shapes: [
        { type: 'rect', name: 'ниша для подключения', x: 0, y: 81, w: 132, h: 132, r: 20, layer: 'JETDESK_PULT_POCKET' },
        { type: 'slot', name: 'паз под гайку', x: -52.28, y: 39.93, w: 8.85, d: 8.05, angle: 90, layer: 'JETDESK_PULT_NUT' },
        { type: 'slot', name: 'паз под гайку', x: 52.28, y: 39.93, w: 8.85, d: 8.05, angle: 90, layer: 'JETDESK_PULT_NUT' },
        { type: 'path', name: 'пульт', layer: 'PHYSICAL', verts: [
          { x: -65.13, y: -1, bulge: 0 },
          { x: 65.13, y: -1, bulge: 0 },
          { x: 65.05, y: 3.3, bulge: 0 },
          { x: 63.23, y: 7.55, bulge: 0 },
          { x: 63.23, y: 77.91, bulge: 0 },
          { x: -63.23, y: 77.91, bulge: 0 },
          { x: -63.23, y: 7.55, bulge: 0 },
          { x: -65.05, y: 3.3, bulge: 0 },
        ] },
      ],
    },
    moveDeskMax: {
      sku: 'DM70',
      label: 'Пульт DM70 / DM60 (MoveDesk)',
      supplierSku: '',
      supplierMark: '',
      shapes: [
        { type: 'rect', x: 0, y: 7.5, w: 130, h: 65, layer: 'PHYSICAL' },
        { type: 'rect', x: 0, y: 20, w: 130, h: 40, layer: 'PHYSICAL' },
        { type: 'hole', x: -48, y: 25, kind: 'B' },
        { type: 'hole', x: 48, y: 25, kind: 'B' },
      ],
    },
    rivalHome: {
      sku: 'RH60',
      label: 'Пульт RH60',
      supplierSku: '',
      supplierMark: '',
      shapes: [
        { type: 'rect', x: 0, y: 15, w: 134, h: 70, layer: 'PHYSICAL' },
        { type: 'rect', x: 0, y: 25, w: 134, h: 50, layer: 'PHYSICAL' },
        { type: 'hole', x: -52.5, y: 25, kind: 'B' },
        { type: 'hole', x: 52.5, y: 25, kind: 'B' },
      ],
    },
    dmdf: {
      sku: 'DMDF MC-DNELC03',
      label: 'Пульт DMDF',
      supplierSku: '',
      supplierMark: '',
      shapes: [
        { type: 'rect', x: 0, y: 14, w: 128, h: 28, layer: 'PHYSICAL' },
        { type: 'slot', x: 0, y: -10, w: 148, d: 20, layer: 'PHYSICAL' },
        { type: 'hole', x: -48.75, y: 20, kind: 'B' },
        { type: 'hole', x: 48.75, y: 20, kind: 'B' },
      ],
    },
    x2dmPro: {
      sku: 'X2DM-PRO',
      label: 'Пульт X2DM-PRO',
      supplierSku: 'CTRL-PLUS02-X2DM-PRO-BLACK',
      supplierMark: '',
      notes: `Крепление — пазы Ø4 с ходом 9.2 мм, расстояние между ними 97.6 мм; отверстие ставится в центр каждого паза.`,
      shapes: [
        { type: 'rect', x: 0, y: 14.5, w: 128, h: 29, layer: 'PHYSICAL' },
        { type: 'rect', x: 0, y: -9, w: 128, h: 18, layer: 'PHYSICAL' },
        { type: 'hole', x: -48.8, y: 19.8, kind: 'B' },
        { type: 'hole', x: 48.8, y: 19.8, kind: 'B' },
      ],
    },
  },
});
