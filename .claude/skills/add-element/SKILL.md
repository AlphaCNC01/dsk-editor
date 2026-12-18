---
name: add-element
description: Add a new embeddable element (pult, charger, hub, pocket, bracket...) or a new variant of an existing one to the DSK tabletop editor, or change an existing element's geometry — from dimensions given in text, an SVG/DXF, or a photo/PDF of a drawing. Covers the data file format (defineElement + shapes), coordinates, layers and machining, hole kinds, registration, UI section, and checking the result on the element's drawing sheet. Use whenever the task is to add, edit or redraw an element in js/elements/.
---

# Adding or changing an element

The format reference is `js/elements/GUIDE.md`: read it first, every time.
This skill is the procedure around it. Talk to the user in their language
(Russian in this project); `notes` and labels in the data files are
Russian too, like the existing ones.

This needs the element-file format (`defineElement` + `shapes`) and the
tools in `tools/`: if `tools/check-elements.js` or `tools/sheet.js` is
missing, the checkout predates them — say so and stop.

## 1. Collect the inputs and ask for what's missing

Never guess a dimension, a depth or a position. Before writing anything, have:

- **What it is**: name (`label`), article (`sku`), supplier article and mark
  (`supplierSku`, `supplierMark`; empty strings if unknown — say so).
- **New element or new variant?** A variant of an existing element if it is
  the same kind of thing placed the same way (another pult model, another
  pocket size): look at `node tools/sheet.js` (lists elements and variants)
  and the existing data files.
- **Variant key** (and for a new element its `id` / `paramsKey`): propose one
  (camelCase latin, like the neighbours) and have the user confirm it — keys
  are stored in saved projects and can never change afterwards.
- **Geometry source**: dimensions in text, an SVG/DXF file, or a drawing as an
  image/PDF. Note the units (mm expected) and whether the source's Y axis
  points down (SVG, images, screen coordinates do) — the data is **Y up**.
- **What is milled and how**: for every outline, is it a reference outline of
  the bought part (not milled: `PHYSICAL` if it sits right under the
  tabletop, `PHYSICAL_BELOW` if it hangs or stands lower), a through cut (`CUTOUT`), or a
  pocket — and if a pocket, its depth, from which face, and whether an
  existing layer in `js/core/layers.js` already has exactly that machining.
  If none matches, a new layer is needed and its machining values must come
  from the user.
- **Mounting holes**: positions and kind — A (Ø9 / counterbore Ø12) or B
  (Ø6 / Ø8), see `Holes.KINDS` in `js/core/holes.js`. Their depths are not
  an input: they come from the kind's layers (`HOLE_B` / `HOLE_B_CS` etc. in
  `js/core/layers.js`) and are the same for every element. Another fastener
  size is a new kind there plus two layers: confirm with the user first.
- **Reference point `(0,0)`** and placement: where the element attaches
  (a point on the tabletop edge for edge-mounted parts, otherwise usually the
  centre); for a new element also the default anchor/inset in the UI
  (`ui.defaults`) — a new variant is placed like its element.
- **Cable channel**: does a channel start or end at this element (`cableNode`,
  see GUIDE "Cable channels")? Only if the user wants it.

Ask all open questions in one message.

## 2. Write the geometry

- Prefer primitives: `rect` (centre, `w`, `h`, `r?`), `circle`, `slot`,
  `hole`. Use `path` only for outlines that are not one primitive (traced
  shapes, a pocket with a tab). The drawing sheet dimensions primitives
  fully; for a `path` it gives the bounding box, the arc radii and the
  coordinates of straight axis-parallel edges only.
- From an SVG/DXF: read the coordinates out of the file yourself (`<rect>`,
  `<circle>`, path commands; DXF LWPOLYLINE vertices with bulge in code 42),
  flip Y for SVG, move the origin to the agreed `(0,0)`, and recognise
  primitives (4 axis-aligned vertices = rect, two 180° arcs = circle). Round
  to 0.01 mm, or to what the source really means (a 59.9998 is 60).
  The user can also import the SVG in the geometry editor («Импорт SVG»).
- From an image or PDF: take only dimensions written on it; if something is
  only drawn but not dimensioned, ask.
- `path` vertices: `{x, y, bulge}`, closed automatically; bulge =
  tan(arc angle / 4), positive = counter-clockwise, 90° fillet = ±0.414214.
  Wind outlines counter-clockwise (the app normalises, but keep files tidy).
- Every shape may get a `name` — use it for anything non-obvious ("окно
  дисплея"); it appears in the editor and in the sheet's table.

## 3. The data file

- New element: `js/elements/<kebab-name>.js` with one `defineElement({...})`
  — copy the layout of an existing file (`js/elements/phone-stand.js` has a
  `ui` block, `js/elements/pult.js` holes and paths),
  since the geometry editor rewrites files in exactly that layout. Put where
  the geometry came from and anything unusual into `notes` (element) or the
  variant's `notes`, not into comments.
- `id` camelCase, `paramsKey` its plural for the instance list (`usbHub` /
  `usbHubs`), `defaultVariant`, a `ui` block (`label`, `addLabel`,
  `defaults: { anchor, insetX, insetY }`) unless the UI section needs computed
  defaults — then a rule in `js/elements/logic/placement.js` and a line in
  `SECTIONS` of `js/ui/element-managers.js`
  (GUIDE "Adding an element", step 3).
- Sizes the user wants to set per placed instance (a spacing, the size of
  the part held): `params` (GUIDE "Instance parameters") — give the shapes
  they drive a `name`. Prefer a fixed size unless the user asks for this.
- New variant: a new key in `variants` of the existing file. Variant keys are
  stored in users' saved projects: **never rename or remove an existing key**.
- New layer (if agreed): add it to the registry in `js/core/layers.js`
  following the neighbouring entries (DXF colour, `style`, `machining`).
- Register a new file: `node tools/register-elements.js` (updates
  `index.html`, `geometry-editor/index.html`, `sw.js`).

## 4. Check

1. `node tools/check-elements.js` — 0 errors.
2. `node tools/register-elements.js --check` — everything up to date.
3. Look at the drawing: `node tools/sheet.js <id> <variant> -o <scratchpad>/<id>-<variant>.png`
   and open the PNG. Compare every number on it with the source: overall
   size, hole coordinates (on the ordinate dimensions — the table lists
   holes per kind without positions unless there is only one), the table's
   sizes and machining. Check the element
   is not upside down or mirrored (Y up!) and `(0,0)` is where agreed.
4. If the element changes how something is placed or routed (new `ui`
   defaults, `cableNode`, a rule in `placement.js`), also run `node tools/golden.js`:
   only what was meant to change may differ.
5. Show the user the sheet (path to the PNG) and list any assumptions made.

## 5. Changing an existing element

Same rules: edit the shapes in the data file (or let the user do it in the
geometry editor), keep variant keys, re-run the checks and look at the sheet.
If the change is meant to be geometry-neutral (reformatting, primitives
instead of an equivalent path), prove it: `node tools/check-elements.js
--snapshot <scratchpad>/before.json` before and `--compare` after.

## 6. Commit (only when the user asks)

One commit per element or variant, message in the history's style, e.g.
`Add X2DM-PRO control panel (CTRL-PLUS02-X2DM-PRO-BLACK)` or
`Update RH60 frame geometry`.
