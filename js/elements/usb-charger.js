// Element data file: geometry and metadata only, one defineElement() call.
// Edit it in the geometry editor (geometry-editor/index.html) or by hand,
// keeping this layout: the editor rewrites the whole file on save.
// Format: js/elements/GUIDE.md, shapes: js/core/shapes.js.
defineElement({
  id: 'usbCharger',
  paramsKey: 'usbChargers',
  defaultVariant: 'standard',
  notes: `Торцевая USB-зарядка. Исходник был нарисован вверх ногами — отражён по вертикали. (0,0) на 4 мм выше нижнего края корпуса: при отступе 0 от нижнего края столешницы корпус выступает за край на 4 мм.
Положение по вертикали фиксировано конструкцией; по горизонтали по умолчанию — отступ подстолья + 220 мм.`,
  variants: {
    standard: {
      sku: 'USB-TC',
      label: 'Торцевая зарядка USB + Type-C',
      supplierSku: '',
      supplierMark: '',
      notes: `cableNode — середина верхнего края корпуса, выход вверх (+Y), к ближайшей кабельной выемке.`,
      cableNode: { x: 0, y: 44, dir: { x: 0, y: 1 } },
      shapes: [
        { type: 'path', layer: 'PHYSICAL', verts: [
          { x: 29, y: 0, bulge: 0 },
          { x: 20, y: 0, bulge: 0 },
          { x: 20, y: 20, bulge: 0 },
          { x: -20, y: 20, bulge: 0 },
          { x: -20, y: 0, bulge: 0 },
          { x: -29, y: 0, bulge: 0 },
          { x: -29, y: -1, bulge: 0.4142 },
          { x: -26, y: -4, bulge: 0 },
          { x: 26, y: -4, bulge: 0.4142 },
          { x: 29, y: -1, bulge: 0 },
        ] },
        { type: 'path', layer: 'USB_CHARGER_POCKET', verts: [
          { x: 19.5, y: 38, bulge: 0.4142 },
          { x: 13.5, y: 44, bulge: 0 },
          { x: 0, y: 44, bulge: 0 },
          { x: -13.5, y: 44, bulge: 0.4142 },
          { x: -19.5, y: 38, bulge: 0 },
          { x: -19.5, y: 20, bulge: 0.4142 },
          { x: -13.5, y: 14, bulge: 0 },
          { x: 13.5, y: 14, bulge: 0.4142 },
          { x: 19.5, y: 20, bulge: 0 },
        ] },
      ],
    },
  },
});
