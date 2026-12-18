// Element data file: geometry and metadata only, one defineElement() call.
// Edit it in the geometry editor (geometry-editor/index.html) or by hand,
// keeping this layout: the editor rewrites the whole file on save.
// Format: js/elements/GUIDE.md, shapes: js/core/shapes.js.
defineElement({
  id: 'wirelessCharger',
  paramsKey: 'chargers',
  defaultVariant: 'standard',
  notes: `Беспроводная зарядка. Данные из ArtCAM SVG производителя, (0,0) — геометрический центр.
Три контура — значок на лицевой стороне (молния и две дуги), четвёртый — выемка под модуль на нижней стороне (WIRELESS_POCKET).
Выемка поворачивается отдельно от гравировки (поле экземпляра pocketRotation), гравировку можно отключить (engraving: false).`,
  pocketLayers: ['WIRELESS_POCKET'],
  variants: {
    standard: {
      sku: 'BZ',
      label: 'Беспроводная зарядка',
      supplierSku: '',
      supplierMark: '',
      notes: `cableNode — верхний (+Y) кончик выемки под модуль, выход вверх, к Т-образному вырезу у верхнего края столешницы.`,
      cableNode: { x: 0, y: 53.1095, dir: { x: 0, y: 1 } },
      shapes: [
        { type: 'path', layer: 'ENGRAVING', verts: [
          { x: -26.4914, y: -1.0651, bulge: 0.62501483 },
          { x: -24.4493, y: -5.059, bulge: 0 },
          { x: -6.3497, y: -4.9705, bulge: 0 },
          { x: -15.9346, y: -39.3432, bulge: 0.35646076 },
          { x: -14.5962, y: -42.2547, bulge: 0.35646078 },
          { x: -11.4761, y: -41.525, bulge: 0 },
          { x: 26.4743, y: 7.0011, bulge: 0.63274294 },
          { x: 24.4244, y: 11.0183, bulge: 0 },
          { x: 5.8147, y: 10.7397, bulge: 0 },
          { x: 10.5256, y: 39.6092, bulge: 0.34255076 },
          { x: 8.993, y: 42.316, bulge: 0.34255076 },
          { x: 5.9906, y: 41.5029, bulge: 0 },
        ] },
        { type: 'path', layer: 'WIRELESS_POCKET', verts: [
          { x: 0, y: 53.1095, bulge: 0.40227135 },
          { x: -15.9857, y: 37.7647, bulge: 0.66241657 },
          { x: -15.9859, y: -37.7653, bulge: 0.40225204 },
          { x: -0.0005, y: -53.1095, bulge: 0.40225206 },
          { x: 15.9863, y: -37.7667, bulge: 0.66240831 },
          { x: 15.9863, y: 37.7654, bulge: 0.40227133 },
        ] },
        { type: 'path', layer: 'ENGRAVING', verts: [
          { x: 42.4151, y: 42.4374, bulge: 0.41355164 },
          { x: 38.8835, y: 42.4222, bulge: 0.41355159 },
          { x: 38.8907, y: 38.8906, bulge: -0.41446643 },
          { x: 38.8907, y: -38.8909, bulge: 0.4142134 },
          { x: 38.8906, y: -42.4263, bulge: 0.4142134 },
          { x: 42.426, y: -42.4264, bulge: 0.41496756 },
        ] },
        { type: 'path', layer: 'ENGRAVING', verts: [
          { x: -38.8902, y: 38.8905, bulge: 0.41421365 },
          { x: -38.8903, y: 42.4262, bulge: 0.41421365 },
          { x: -42.426, y: 42.426, bulge: 0.4145031 },
          { x: -42.4261, y: -42.4264, bulge: 0.41421361 },
          { x: -38.8904, y: -42.4266, bulge: 0.41421361 },
          { x: -38.8902, y: -38.8909, bulge: -0.41474487 },
        ] },
      ],
    },
  },
});
