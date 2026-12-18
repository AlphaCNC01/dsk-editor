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
| Default places that depend on other things | `js/elements/logic/placement.js` |
| Titles of those sections, cable-channel sources | `js/ui/element-managers.js` |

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

### Instance parameters

Some elements need a number per placed instance — the spacing of two
brackets, the size of the part they hold (see `js/elements/pc-holder.js`).
Declare them in `params`; the file's shapes stay at the defaults, and each
parameter lists the **named** shapes it changes:

```js
params: [
  { key: 'spacing', label: 'Между кронштейнами (по центрам)', default: 400, min: 100,
    drives: [{ shape: 'задняя полка', field: 'y' }, { shape: 'системный блок', field: 'y', k: 0.5 }] },
  { key: 'pcWidth', label: 'Ширина системного блока', default: 215, drives: [{ shape: 'системный блок', field: 'w' }] },
],
```

A value `v` adds `k × (v − default)` (k defaults to 1) to `field` of every
shape with that `name` — so a parameter can move shapes (`x`, `y`) or resize
them (`w`, `h`, `d`; a rect grows about its centre). The app shows one number
field per parameter in the element's section (empty = default) and stores
the values in the project. A default that depends on the tabletop goes into
`paramDefaults` of its rule in `js/elements/logic/placement.js` (the light's
length). A parameter with `variants: ['circle']` belongs to those
variants only: its field is shown just for them, and its shapes are looked
for just there (the through cutout's diameter vs. width and depth). With `dimension: true` the drawing dimensions the
first driven shape along that field (the light's length). The editor and the
drawing sheet show the defaults. `node tools/check-elements.js` checks the declarations and the
geometry with every parameter changed.

### Callout

A variant with `callout: 'LED'` gets that text on the drawing, with an arrow to
the element (preview and all exports), whenever dimension lines are on; the
instance's own «Размерные линии» switch doesn't hide it.

### Layers

`layer` picks the colour in preview/exports and how the contour is machined
(`js/core/layers.js`, see the comment at the top of the registry). Common ones:
`PHYSICAL` (reference outline of a bought part fixed right under the tabletop,
not machined), `PHYSICAL_BELOW` (same, for what is further down and doesn't
touch it: feet, a PC, a tray's body; drawn pale and dashed), `CUTOUT`
(through cut, cutter inside), pocket layers such as `USB_CHARGER_POCKET`,
`CABLE_POCKET`. If a new element needs its own depth, add a layer there:

```js
MY_POCKET: { name: 'MY_POCKET', color: 4,           // DXF colour index
  style: { stroke: '#e0a84a', fillOpacity: 0.15, dashed: true },
  machining: { side: 'bottom', depth: 6, depthAnchor: 'top', millType: 'pocket', entry: 'spiral' } },
```

A layer without `machining` is drawn and exported but never milled.

## Underframe

`underframe` variants are one leg each (the logic mirrors it into the right
leg), except corner frames (`corner: true`, e.g. `PE333`): their shapes are
the whole frame assembled at reference arm lengths, each tagged
`part: 'corner' | 'endX' | 'endY'`, and `js/elements/logic/underframe.js`
moves the end legs, turns and mirrors it (see the variant's notes).

## Adding an element

1. Write `js/elements/<name>.js` (one `defineElement`), by hand or in the geometry editor.
2. Register the file: `node tools/register-elements.js` (updates `index.html`,
   `geometry-editor/index.html` and `sw.js`; the editor does it itself when it
   creates an element).
3. UI section:
   - simple defaults (fixed anchor/inset) → a `ui` block in the data file, nothing else
     (`ui.choices` adds selects for data that isn't geometry, e.g. the outlet block's colour);
   - defaults computed from other params (follow the underframe, a tray, ...),
     a custom type selector or a cable-channel source → a rule in `RULES` of
     `js/elements/logic/placement.js` (defaults) and a line in `SECTIONS` of
     `js/ui/element-managers.js` (titles, selects) instead of `ui`.
   Sections appear in the order of the data files in `index.html`.
4. Check: `node tools/check-elements.js` (validates every variant).

A new **variant** of an existing element is only a new key in `variants`; the
type selector picks it up automatically (`sku — label`).

A variant that is no longer sold gets `hidden: true`: it drops out of the type
selector (new instances can't pick it), but old projects that use it still
open, draw and show it in their own row. Don't delete such a variant.

Saved projects store variant keys and positions only, so geometry can change
freely; renaming or removing a variant key breaks old projects that use it.

## Geometry editor

`geometry-editor/index.html` (Chrome or Edge; from `file://` or the hosted
app). «Выбрать папку проекта» → the repository folder: from then on «Сохранить»
(Ctrl+S) writes the data file in place, and «Новый элемент» creates and
registers a new one. Without folder access (Firefox, Safari) the file is
downloaded instead and has to be copied into `js/elements/` by hand.

- «Холст»: draw and edit shapes (tools V R C S H P M, snapping, numeric
  properties on the right, undo per element); «Импорт SVG» adds shapes from an
  SVG file, recognising circles and rectangles.
- «Код»: the data file's text, editable; changes apply to the canvas.
- «Чертёж»: the variant's drawing sheet (below).

The editor checks a variant before saving (known layers and hole kinds,
positive sizes) and asks before overwriting a file changed on disk since it
was loaded.

## Drawing sheet

`js/core/element-sheet.js` draws one variant on an A4/A3 sheet: geometry to a
standard scale, overall size, ordinate dimensions from `(0,0)` (centres of
holes, circles, rects and slots; straight axis-parallel edges of paths), a
table of shapes (size, centre, machining from `Layers`) and a title block
(`label`, `sku`, `supplierSku`/`supplierMark`). Lines on layers with
`machining` are drawn solid, reference layers dashed.

- In the editor: tab «Чертёж» → SVG, PNG, DXF (geometry 1:1 in mm, sheet on
  `DIMENSIONS`, text in code page ANSI_1251), «Печать / PDF» (prints true to scale at 100 %).
- From the command line:
  `node tools/sheet.js` lists elements and variants;
  `node tools/sheet.js <id> [variant] -o out.svg|out.png|out.dxf`
  `[--format A4|A3] [--orientation landscape|portrait] [--scale 1:2]`
  (PNG via headless Chrome/Edge).

What the sheet dimensions comes from the primitives, which is one more reason
to prefer `rect`/`circle`/`slot`/`hole` over `path`.

## Checks

- `node tools/check-elements.js` validates every variant of every registered
  element (layers, closed contours, non-zero size, hole kinds).
- `node tools/register-elements.js --check` reports data files that aren't
  registered (or registrations without a file).
- Before a refactor that must not change geometry:
  `node tools/check-elements.js --snapshot <file>` before, `--compare <file>`
  after (any start vertex / direction of a contour counts as equal).
- `node tools/editor-smoke.js` drives the geometry editor headless with real
  mouse/keyboard events (drawing, snapping, handles, undo, operations, code and
  sheet tabs, saving against an in-memory copy of the files); run it after
  changing the editor or `js/core/`.
- `node tools/app-fingerprint.js > out.json` opens the real app headless with
  every variant placed and prints contours, dimensions, G-code moves and console
  errors; diff two of them to prove a change didn't alter the app's output.

## Cable channels

An element can be a channel **source** or **target** through its variant's
`cableNode` (`{x, y, dir: {x, y}}`, local space: where the channel starts and
in which direction it leaves). A source with several cables lists them in
`cableNodes: [{x, y, dir}, ...]` instead: one channel from each, all to the
instance's one target (the JetDesk pult's three cables).

- Target: the kinds and their numbering (`'tslot:<n>'`, `'smallPocket:<n>'`,
  `'bigPocket:<n>'`) are in `js/core/cable-targets.js`; `resolveCableTargets` in
  `js/elements/logic/cable-channels.js` returns every node the channel may end
  at (a T-slot's two entries, a pocket's four sides). A new kind needs both.
- Source: a line with `cableTargetLabel` in `SECTIONS` (see `chargers`,
  `pults` in `js/ui/element-managers.js`) and one `collectRequests(...)`
  line in `buildContours` of `cable-channels.js` (channel width and layer).
- If the chosen target no longer exists, the channel is skipped (no fallback).
- The light's channels have no target to pick: from each light (its groove's end nearer the
  pocket) and from each light button to the power supply pocket with the same number, or the
  first one (`collectLightRequests` in `cable-channels.js`); no pocket, no channel.
- A source node can start deeper than the channel: `cableNode: { ..., depth, depthAnchor, rampLength? }`
  (depth read like a layer's machining depth, `depthAnchor` 'bottom' by default). G-code then
  also cuts a slope from that depth up to the channel's own (CNC-only layer `CABLE_CHANNEL_RAMP`,
  default slope 1:5), entering from the element's own pocket — the pocket must be at least that
  deep around the node (the USB-C hub: `depth: -1, depthAnchor: 'center'`).
- Connectors along a channel (a cable lengthened with extension cords): `cableNode: { ...,
  connectors: { first, every, length } }` (mm from the node along the channel). Each connector
  that starts before the channel's end gets a straight 75×13 pocket (layer
  `CABLE_CHANNEL_CONNECTOR`, 7 mm deep), centred on it. The USB-C hub: 300 / 960 / 60. The router keeps
  its bends and groove crossings (dips) out of these stretches when it can.
- All channels are laid out together by `ChannelRouter`
  (`js/core/channel-router.js`): around every feature milled from the
  underside or cut through (a new element's layers count automatically,
  unless listed in `NOT_OBSTACLE` in `cable-channels.js` or cut from the top),
  15 mm from the edge and 8 mm from other features and channels.
- A groove on a layer with `channelCrossing: true` in `js/core/layers.js` (the light's
  `LIGHT_GROOVE`) is not an obstacle: a channel crosses it in one straight leg, square across
  where it can, and dips under it — layer `CABLE_CHANNEL_DIP` (drawn), the channel's floor
  sloping down by the groove's depth (slope `DIP_SLOPE` in `cable-channels.js`, ~1:6.7),
  flat under the groove, and back up.

## Top notches

`topNotches` (T-slot / rectangular cutouts in the tabletop's top edge) are not
elements: they cut the tabletop outline itself (`js/elements/logic/tabletop.js`)
and have their own hand-written list manager (`topNotchMgr`).
