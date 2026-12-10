# Elements: data files, shapes, adding a new element

Every file directly in `js/elements/` is an **element data file**: one
`defineElement({...})` call with geometry and metadata, no logic. The geometry
editor (`geometry-editor/index.html`) reads and rewrites these files, so keep
to the layout `js/core/element-file.js` writes (the editor normalizes it on save).

Logic lives elsewhere:

| What | Where |
|---|---|
| shape primitives → contours | `js/core/shapes.js` |
| mounting hole kinds (A, B) | `js/core/holes.js` |
| layers (colour, DXF colour, machining) | `js/core/layers.js` |
| `defineElement`, placement (anchor + inset, rotation, mirror) | `js/core/elements.js` |
| file format writer + registration of data files | `js/core/element-file.js` |
| tabletop outline, underframe placement, cable channels | `js/elements/logic/` |
| UI sections with computed defaults, cable-channel sources | `js/ui/element-managers.js` |

## Data file

```js
defineElement({
  id: 'usbHub',                 // element id (Elements.def('usbHub'))
  paramsKey: 'usbHubs',         // key of the instance list in params and in saved projects
  defaultVariant: 'standard',
  notes: `Where the geometry comes from, how it is mounted...`,
  ui: {                         // optional, see "UI section" below
    label: 'USB-C хабы', addLabel: 'Добавить USB-C хаб',
    defaults: { anchor: 'bottomRight', insetX: 220, insetY: 0 },
    // dimensionsDefault: false,
  },
  variants: {
    standard: {                 // variant key: stored in saved projects, never rename it
      sku: 'USB-HUB', label: 'USB-C хаб', supplierSku: '', supplierMark: '',
      notes: `optional, per variant`,
      cableNode: { x: 72.9, y: 16.75, dir: { x: 1, y: 0 } },   // optional
      shapes: [
        { type: 'rect', x: 0, y: 20, w: 110, h: 40, layer: 'PHYSICAL' },
        { type: 'hole', x: -46, y: 25, kind: 'B' },
      ],
    },
  },
});
```

Coordinates are millimetres in the element's own local space, **Y up**.
`(0,0)` is the element's reference point: placement (anchor + inset), rotation
and mirroring all happen about it. For an element mounted at the tabletop edge
it is a point on that edge (pult, USB charger); otherwise usually the centre.

### Shapes

| type | fields | notes |
|---|---|---|
| `rect` | `x, y` (centre), `w, h`, `r?` (corner radius), `angle?` (deg CCW) | |
| `circle` | `x, y, d` | |
| `slot` | `x, y` (centre), `w` (overall length), `d` (width), `angle?` | rounded ends |
| `hole` | `x, y, kind` | mounting hole + counterbore; sizes **and layers** come from `Holes.KINDS[kind]` (A: Ø9/Ø12 on HOLE_A/HOLE_A_CS, B: Ø6/Ø8 on HOLE_B/HOLE_B_CS) |
| `path` | `verts: [{x, y, bulge}]`, `layer` | any closed outline; `bulge` = tan(arc angle / 4), positive = CCW, 0 = straight |

Every shape may have a `name` (shown in the editor and on the element drawing).
Use primitives wherever the shape is one: they keep the real dimensions
(w, h, r, d), which the editor edits and the drawing dimensions. Use `path` for
traced outlines (SVG imports etc.).

### Layers

`layer` picks the colour in preview/exports and how the contour is machined
(`js/core/layers.js`, see the comment at the top of the registry). Common ones:
`PHYSICAL` (reference outline of the bought part, not machined), `CUTOUT`
(through cut, cutter inside), pocket layers such as `USB_CHARGER_POCKET`,
`CABLE_POCKET`. If a new element needs its own depth, add a layer there:

```js
MY_POCKET: { name: 'MY_POCKET', color: 4,           // DXF colour index
  style: { stroke: '#e0a84a', fillOpacity: 0, dashed: true },
  machining: { side: 'bottom', depth: 6, depthAnchor: 'top', millType: 'pocket', entry: 'spiral' } },
```

A layer without `machining` is drawn and exported but never milled.

## Adding an element

1. Write `js/elements/<name>.js` (one `defineElement`), by hand or in the geometry editor.
2. Register the file: `node tools/register-elements.js` (updates `index.html`,
   `geometry-editor/index.html` and `sw.js`; the editor does it itself when it
   creates an element).
3. UI section:
   - simple defaults (fixed anchor/inset) → a `ui` block in the data file, nothing else;
   - defaults computed from other params (follow the underframe, a tray, ...),
     a custom type selector or a cable-channel source → a hand-written
     `UI.createEmbeddableManager` in `js/ui/element-managers.js` plus its line in
     `UI.ELEMENT_MANAGERS` (a hand-written manager wins over `ui`).
   Sections appear in the order of the data files in `index.html`.
4. Check: `node tools/check-elements.js` (validates every variant).

A new **variant** of an existing element is only a new key in `variants`; the
type selector picks it up automatically (`sku — label`).

Saved projects store variant keys and positions only, so geometry can change
freely; renaming or removing a variant key breaks old projects that use it.

## Cable channels

An element can be a channel **source** or **target** through its variant's
`cableNode` (`{x, y, dir: {x, y}}`, local space: where the channel starts and
in which direction it leaves).

- Target: `resolveCableTarget` in `js/elements/logic/cable-channels.js`
  understands `'tslot:<n>'` and `'smallPocket:<n>'` / `'bigPocket:<n>'`; a new
  target kind needs one more branch there.
- Source: a hand-written manager with `cableTargetLabel` (see `chargerMgr`,
  `pultMgr` in `js/ui/element-managers.js`) and one `routeToChosenTarget(...)`
  line in `buildContours` of `cable-channels.js` (channel width and layer).
- If the chosen target no longer exists, the channel is skipped (no fallback).

## Top notches

`topNotches` (T-slot / rectangular cutouts in the tabletop's top edge) are not
elements: they cut the tabletop outline itself (`js/elements/logic/tabletop.js`)
and have their own hand-written list manager (`topNotchMgr`).
