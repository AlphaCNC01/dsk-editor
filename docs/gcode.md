# G-code generation

How the export of CNC programs (`.tap`) for the shop's router works. The programs have been tested on the machine. Working production programs to compare against are in `docs/reference/*.nc`.

## Machine and conditions

- Controller software: **NCStudio 5.5.60**. No tool changer: one file per (side, cutter), the cutter is changed by hand, `T1M6` in the header. Cutters of one diameter on one side share a file, on the longest of them (a 4x17 job plus a 4x22 one = one 4x22 file).
- Stock is furniture panel cut to size and held by vacuum. **No tabs and no onion skin**; through-cuts go down to Z0.
- Simplicity first: dull cutters, an imprecise machine, weak vacuum. Settings must be easy to tweak; no complex strategies.
- Z zero is the table surface; the top of the board is Z = thickness. Safe height is a fixed Z50.
- Self-intersecting contours are not checked automatically — they are checked by hand.

## Modules

| File | Global | Contents |
|---|---|---|
| `js/export/gcode-profile.js` | `GCodeProfile` | cutter catalog (spindle speed, feed, depth per pass, stepover), cutter choice by depth, `resolveDepth`, feed by operation type, machine motion limits for the time estimate |
| `js/export/gcode-geometry.js` | `GCodeGeometry` | shared plain-geometry helpers (bulge centre, area/winding, Douglas–Peucker) |
| `js/export/gcode-machine.js` | `GCodeMachine` | conversion to machine coordinates (bottom-side mirror, orientation), contour → machine-space shape |
| `js/export/gcode-offset.js` | `GCodeOffset` | tool-radius compensation (cavalier, Clipper fallback), climb direction, pocket rings, circles |
| `js/export/gcode-arcs.js` | `GCodeArcs` | arc fitting: polyline → G1 lines and G2/G3 arcs |
| `js/export/gcode-toolpath.js` | `GCodeToolpath` | depth passes, entry strategies, holes, linked pocket rings, T-slot raster → abstract `Move`s |
| `js/export/gcode-post.js` | `GCodePost` | `Move[]` → NCStudio text; the only module that knows the dialect |
| `js/export/gcode.js` | `ExportGCode` | grouping by (side, cutter), machining order, file names, download |
| `js/export/gcode-preview.js` | `GCodePreview` | toolpath overlay on the preview, machining time, warnings |

Pipeline: `entries → (profile) → machine shapes → offset → moves (entries, arcs) → ordering → post → text`. The modules load in that order (index.html); each one only uses the ones before it. The preview is built from the same programs as the export (`ExportGCode.buildPrograms`).

**Move** (absolute machine coordinates, mm): `{ t: 'rapid', x?, y?, z? }` → G0; `{ t: 'line', x?, y?, z?, f? }` → G1; `{ t: 'arc', cw, x, y, i, j, z?, f? }` → G2/G3 (I/J — centre offset from the arc's start).

## Output format (as in the reference programs)

- Header: `T1M6`, `G17`, `G0Z50.000`, `G0X0.000Y0.000S<rpm>M3`. Footer: `G0Z50.000`, `G0X0.000Y0.000` (twice), `M30`, empty line.
- Coordinates with 3 decimals, modal output (repeated X/Y/Z and `G1` are omitted), feed as `G1F<feed>` or in the first `G1`.
- **CRLF** line endings.
- File name: `<order>-{face|back}-<d>x<len>.tap`, e.g. `DSK1231-back-4x22.tap` (face = лиц/top, back = тыл/bottom). ASCII only — some machines refuse Cyrillic file names; a Cyrillic order number is transliterated.

## Cutters and cutting data

- Cutter choice: shallow cuts — ⌀4, deep cuts — ⌀8 (flute length by board thickness). Values are in `gcode-profile.js`. A layer may name its cutter instead (`machining.tool`, e.g. `'4x22'` for the USB-C hub pocket, narrower than ⌀8); a cut deeper than the cutter's flute gives a warning.
- A pocket that deepens a shallower one (`machining.startDepth`, the USB-C hub's 17 / 19 inside its 15.5) starts its passes from that floor instead of the face; its higher `order` makes it come after.
- Cutting data depends on diameter, not length: ⌀4 — S24000, cut F6000, engraving F3000; ⌀8 — S18000, F4000.
- Engraving is chosen by the layer's semantic type (`ENGRAVING`), not by depth.

## Toolpaths

- **Bottom side** is mirrored in X (the board is flipped by hand). **Orientation** is vertical (rotated 90° CCW), set in one place.
- **Offset** (`outside` / `inside` / `pocket`): cavalier-contours on the contour with arcs (bulge), so arcs stay arcs. Clipper is the fallback (library missing, an exception, or an empty offset, e.g. a slot exactly as wide as the cutter). Quarter-circle bulges in the drawings are rounded (0.4142) and are snapped to the exact tan(π/8) before offsetting, otherwise cavalier fails.
- **Arcs**: circles are analytic, four 90° arcs. Everything else — arcs are restored from the known centres of the source arcs, otherwise least-squares fitting; straight runs are simplified (Douglas–Peucker 0.005 mm). Comparisons that geometry makes exactly equal (a 90° corner against the 90° limit) allow for `TIE`: the last bits of `sin` and `atan2` differ between browser versions and must not change the program.
- **Direction** (climb): inside contours counter-clockwise (G3), outside clockwise (G2).
- **Entry** (the layer's `machining.entry`): `plunge` — straight down (engraving); `zigzag` — zigzag ramp (OUTLINE, CUTOUT, cable channels); `spiral` — spiral (holes, counterbores, pockets). Spiral: up to 3 mm down per lap, then a flat lap with arcs.
- **Circular pockets / holes**: the wall first with a helical descent, then a flat G3 circle; inner rings are linked with straight moves without lifting; a narrow core gets a pass through the centre. A counterbore and a hole with a shared centre are cut one after the other, without lifting.
- **Non-circular pockets**: rings inward until the area runs out; cut from the inside out (wall last); the move between rings stays at depth if the segment doesn't cross the wall, otherwise lift and re-enter.
- **Sloped channel start** (`millType: 'ramp'`, CNC-only layer CABLE_CHANNEL_RAMP): a source whose `cableNode` has a `depth` (the USB-C hub) gets, besides its channel, a ramp from that depth up to the channel's own over `rampLength` (default: slope 1:5). Entered from inside the source's pocket (2 + 1 mm behind the node, already milled: the layer's `order` 2 puts it after the pockets), passes of at most `depthPerPass` out and back along the channel's two rails, each only as far as there is something left. `rampMoves` in `gcode-toolpath.js`.
- **Channel dip under a groove** (`millType: 'dip'`, layer CABLE_CHANNEL_DIP): where a cable channel crosses a groove it may pass under (the light's), its floor goes from the channel's own depth down by the groove's depth (4 → 10 mm, 5.5 → 11.5 mm), stays there under the groove (plus half the channel's width and 1 mm) and comes back up; each slope over the groove's depth / 0.15 (40 mm for the light). Cut after the channel (`order` 2) with the 4x22: entered inside the channel at its own depth, passes of at most `depthPerPass` out and back along the rails over the part still deeper than the last pass. `dipMoves` in `gcode-toolpath.js`.
- **T-slot cutout**: layers with `cnc: true` (OUTLINE_CNC, TSLOT_ENTRY, TSLOT_CUT) are seen only by G-code (`Drawing.build(p, true)`); they are not in the preview or in DXF/SVG/PNG. First the outline without the cutout, then the entry (`millType: 'raster'`: a raster with 1 mm step from the air side, then a lap around the contour, in two depth stages) and the base. Entry direction is from the edge the cutout opens onto, or the cutout's `entryAngle`.

## Machining order

Blind cuts first, then through-cuts, each by ascending `machining.order` (through-cuts last — once a part is cut free the vacuum no longer holds it). Within a class — nearest neighbour by whole contours (rings of one pocket stay together).

## Preview and checks

The "Показать траектории G-code" toggle in the project panel: toolpaths coloured by cutter (⌀4 pink, ⌀8 blue), time estimate per program (acceleration, corners, arcs, the Z limit; the machine's numbers are `MOTION` in `gcode-profile.js`; cutter changes not included; `cornerTime` is an assumption, not yet checked against NCStudio), warnings: cut below the table, toolpath outside the stock, cutter doesn't fit the contour.
