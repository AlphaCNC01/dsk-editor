// Element data file: geometry and metadata only, one defineElement() call.
// Edit it in the geometry editor (geometry-editor/index.html) or by hand,
// keeping this layout: the editor rewrites the whole file on save.
// Format: js/elements/GUIDE.md, shapes: js/core/shapes.js.
defineElement({
  id: 'cablePocket',
  paramsKey: 'cablePockets',
  defaultVariant: 'big',
  notes: `Кабельные выемки, куда сходятся кабель-каналы. cableNode сдвинут к -Y от центра: канал может заканчиваться в любой точке выемки, это просто единое соглашение для обоих размеров.`,
  variants: {
    big: {
      sku: 'КАРМ-Б',
      label: 'Большая',
      supplierSku: '',
      supplierMark: '',
      cableNode: { x: 0, y: -40, dir: { x: 0, y: -1 } },
      shapes: [
        { type: 'path', layer: 'CABLE_POCKET', verts: [
          { x: -40, y: 32, bulge: -0.4142 },
          { x: -32, y: 40, bulge: 0 },
          { x: 0, y: 40, bulge: 0 },
          { x: 32, y: 40, bulge: -0.4142 },
          { x: 40, y: 32, bulge: 0 },
          { x: 40, y: -32, bulge: -0.4142 },
          { x: 32, y: -40, bulge: 0 },
          { x: -32, y: -40, bulge: -0.4142 },
          { x: -40, y: -32, bulge: 0 },
        ] },
      ],
    },
    small: {
      sku: 'КАРМ-М',
      label: 'Малая',
      supplierSku: '',
      supplierMark: '',
      cableNode: { x: 0, y: -25, dir: { x: 0, y: -1 } },
      shapes: [
        { type: 'path', layer: 'CABLE_POCKET', verts: [
          { x: 19, y: 25, bulge: -0.4142 },
          { x: 25, y: 19, bulge: 0 },
          { x: 25, y: 0, bulge: 0 },
          { x: 25, y: -19, bulge: -0.4142 },
          { x: 19, y: -25, bulge: 0 },
          { x: -19, y: -25, bulge: -0.4142 },
          { x: -25, y: -19, bulge: 0 },
          { x: -25, y: 19, bulge: -0.4142 },
          { x: -19, y: 25, bulge: 0 },
        ] },
      ],
    },
  },
});
