// ============================================================================
// Element: Пульт управления подстольем (control panel). Split out from the
// underframe element into its own registration so additional panel designs
// can be added later as sibling variants — "Стандартный" (Standard) is
// taken from the same source drawing as the underframe (see that
// element's comment for the winding/flip verification, which applied to
// the whole combined drawing including this panel); "Встраиваемый с USB"
// (Embedded, USB) is a single-copy panel traced from its own ArtCAM SVG
// export (one real contour — a grey reference rectangle in that source
// file, flush with the tabletop's own bottom edge, was confirmed with the
// person to be a positioning guide from the original drawing, not real
// milling geometry, and was excluded).
//
// Each variant's own `parts` here is a single copy, drawn once at
// whatever position/mirror its own instance resolves to — same as every
// other embeddable element in this app (see registerSimpleEmbeddable).
// Neither variant auto-duplicates a left+right pair on its own; if a
// left-and-right mounting option is wanted, the person adds two separate
// Standard instances (one on each side, one mirrored) through the UI.
//
// Standard's own default position (before any override): a horizontal
// inset from whichever edge the instance's own anchor is closer to
// (underframeInsetH + 65mm, so it lines up with the underframe's own
// placement by default) and a vertical inset of 0 from the tabletop's
// bottom edge (flush against the bottom).
//
// Embedded's own default position: anchored from the tabletop's
// bottom-right corner, horizontal inset defaulting to underframeInsetH +
// 120mm (same "follow the underframe by default" pattern as the USB
// charger's own inset). There's no vertical inset — confirmed with the
// person that only the horizontal position is configurable; the panel
// always sits flush against the bottom edge, same as in the source
// drawing (the shape's own 18mm gap from the bottom edge is already
// baked into its contour, not applied as a separate inset).
// ============================================================================
const PULT_VARIANTS = registerSimpleEmbeddable({
  id: 'pult',
  paramsKey: 'pults',
  defaultVariant: 'standard',
  variants: {
    standard: {
      sku: 'ST',
      label: 'Пульт ST',
      supplierSku: '',
      supplierMark: '',
      parts: [
        // 110x40 body above the tabletop edge
        { verts: [{x:-55.0,y:0.0,bulge:0},{x:55.0,y:0.0,bulge:0},{x:55.0,y:40.0,bulge:0},{x:-55.0,y:40.0,bulge:0}], layer: 'PHYSICAL' },
        // 120x20 flange below the edge
        { verts: [{x:-60.0,y:-20.0,bulge:0},{x:60.0,y:-20.0,bulge:0},{x:60.0,y:0.0,bulge:0},{x:-60.0,y:0.0,bulge:0}], layer: 'PHYSICAL' },
        ...Holes.at(-46, 25, 'B'),
        ...Holes.at(46, 25, 'B'),
      ],
    },
    sensor: {
      sku: 'сенсорный',
      label: 'Сенсорный пульт',
      supplierSku: '',
      supplierMark: '',
      parts: [
        ...Holes.at(-30.8, 33.7, 'B'),
        ...Holes.at(30.8, 33.7, 'B'),
        { verts: [{x:-37,y:58.4,bulge:0},{x:-37,y:0,bulge:0},{x:37,y:0,bulge:0},{x:37,y:58.4,bulge:0.414214},{x:32,y:63.4,bulge:0},{x:-32,y:63.4,bulge:0.414214}], layer: 'PHYSICAL' },
        { verts: [{x:-37,y:0,bulge:0},{x:-37,y:-20.9,bulge:0.414214},{x:-22,y:-35.9,bulge:0},{x:22,y:-35.9,bulge:0.414214},{x:37,y:-20.9,bulge:0},{x:37,y:0,bulge:0}], layer: 'PHYSICAL' },
      ],
    },
    embeddedUsb: {
      sku: 'SST',
      label: 'Встроенный пульт SST',
      supplierSku: '',
      supplierMark: '',
      parts: [
        { verts: [{x:-36.0,y:41.0,bulge:-0.414214},{x:-41.0,y:36.0,bulge:0},{x:-76.5,y:36.0,bulge:0.414214},{x:-80.5,y:32.0,bulge:0},{x:-80.5,y:22.0,bulge:0.414214},{x:-76.5,y:18.0,bulge:0},{x:76.5,y:18.0,bulge:0.414214},{x:80.5,y:22.0,bulge:0},{x:80.5,y:32.0,bulge:0.414214},{x:76.5,y:36.0,bulge:0},{x:-13.0,y:36.0,bulge:-0.414214},{x:-18.0,y:41.0,bulge:0},{x:-18.0,y:46.0,bulge:0.414214},{x:-23.0,y:51.0,bulge:0},{x:-31.0,y:51.0,bulge:0.414214},{x:-36.0,y:46.0,bulge:0}], layer: 'EMBEDED_USB_POCKET' },
        { verts: [{x:-79.0,y:34.0,bulge:0},{x:-79.0,y:0.0,bulge:0},{x:79.0,y:0.0,bulge:0},{x:79.0,y:34.0,bulge:0}], layer: 'PHYSICAL' },
      ],
      // Hardcoded cable-channel node, in this element's own local space:
      // the top of the small tab on the panel's own UNDERFRAME contour
      // (between its two nearby vertices at (-23,51) and (-31,51)) — the
      // natural exit point for a channel running toward the nearest big
      // cable pocket elsewhere on the tabletop. Exit direction is +Y
      // (straight out the top).
      cableNode: { x: -27, y: 51, dir: { x: 0, y: 1 } },
    },
    moveDeskMax: {
      sku: 'DM70',
      label: 'Пульт DM70',
      supplierSku: '',
      supplierMark: '',
      parts: [
        { verts: [{x:-65.0,y:-25.0,bulge:0},{x:65.0,y:-25.0,bulge:0},{x:65.0,y:40.0,bulge:0},{x:-65.0,y:40.0,bulge:0}], layer: 'PHYSICAL' },
        { verts: [{x:-65.0,y:0.0,bulge:0},{x:65.0,y:0.0,bulge:0},{x:65.0,y:40.0,bulge:0},{x:-65.0,y:40.0,bulge:0}], layer: 'PHYSICAL' },
        ...Holes.at(-48, 25, 'B'),
        ...Holes.at(48, 25, 'B'),
      ],
    },
    rivalHome: {
      sku: 'RH60',
      label: 'Пульт RH60',
      supplierSku: '',
      supplierMark: '',
      parts: [
        { verts: [{x:-67.0,y:-20.0,bulge:0},{x:67.0,y:-20.0,bulge:0},{x:67.0,y:50.0,bulge:0},{x:-67.0,y:50.0,bulge:0}], layer: 'PHYSICAL' },
        { verts: [{x:-67.0,y:0.0,bulge:0},{x:67.0,y:0.0,bulge:0},{x:67.0,y:50.0,bulge:0},{x:-67.0,y:50.0,bulge:0}], layer: 'PHYSICAL' },
        ...Holes.at(-52.5, 25, 'B'),
        ...Holes.at(52.5, 25, 'B'),
      ],
    },
    dmdf: {
      sku: 'DMDF MC-DNELC03',
      label: 'Пульт DMDF',
      supplierSku: '',
      supplierMark: '',
      parts: [
        // 128x28 body above the tabletop edge
        { verts: [{x:-64.0,y:0.0,bulge:0},{x:64.0,y:0.0,bulge:0},{x:64.0,y:28.0,bulge:0},{x:-64.0,y:28.0,bulge:0}], layer: 'PHYSICAL' },
        // 148x20 rounded flange below the edge (semicircular ends, r=10)
        { verts: [{x:-64.0,y:-20.0,bulge:0},{x:64.0,y:-20.0,bulge:1},{x:64.0,y:0.0,bulge:0},{x:-64.0,y:0.0,bulge:1}], layer: 'PHYSICAL' },
        ...Holes.at(-48.75, 20, 'B'),
        ...Holes.at(48.75, 20, 'B'),
      ],
    },
    x2dmPro: {
      sku: 'X2DM-PRO',
      label: 'Пульт X2DM-PRO',
      supplierSku: 'CTRL-PLUS02-X2DM-PRO-BLACK',
      supplierMark: '',
      parts: [
        // 128x29 flat mounting plate above the tabletop edge
        { verts: [{x:-64.0,y:0.0,bulge:0},{x:64.0,y:0.0,bulge:0},{x:64.0,y:29.0,bulge:0},{x:-64.0,y:29.0,bulge:0}], layer: 'PHYSICAL' },
        // 128x18 angled button strip below the edge (47mm total depth)
        { verts: [{x:-64.0,y:-18.0,bulge:0},{x:64.0,y:-18.0,bulge:0},{x:64.0,y:0.0,bulge:0},{x:-64.0,y:0.0,bulge:0}], layer: 'PHYSICAL' },
        // Ø4 slots (9.2mm travel), 97.6mm apart: one hole at each slot's centre
        ...Holes.at(-48.8, 19.8, 'B'),
        ...Holes.at(48.8, 19.8, 'B'),
      ],
    },
  },
});
