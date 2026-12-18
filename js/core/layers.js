// ============================================================================
// Layers — the DXF layer registry. Every contour produced by an element
// declares which layer it belongs to; DXF export groups entities by layer
// and emits a proper LAYER table so the names/colors show up in any CAD
// tool's layer manager. Declared here even for layers nothing draws on yet,
// so the drawing is ready to receive future elements (underframe holes,
// insert cutouts, dimension lines) without touching the export code again.
// ============================================================================
const Layers = (() => {
  // DXF color index: 1=red 2=yellow 3=green 4=cyan 5=blue 6=magenta 7=white/black
  //
  // `style` is the ONE place a layer's visual appearance is defined —
  // both the live on-screen preview and the exported SVG/PNG read from
  // it directly (see RenderSVG/Export.SVG below), so adding a layer here
  // with a `style` is enough to make it show up correctly everywhere;
  // no separate CSS class or export style list to keep in sync.
  //   stroke      — hex color for the outline
  //   fillOpacity — 0 for an unfilled/open shape (most reference lines),
  //                 otherwise how solid the layer's own fill reads —
  //                 lower for a layer that's mostly about its outline,
  //                 higher for one where the filled area itself is what
  //                 matters (e.g. a pocket you're milling out)
  //   strokeWidth — line thickness in the drawing's own mm units
  //   dashed      — true for a dashed outline (used to visually
  //                 distinguish layers that would otherwise look similar
  //                 in color/fill, like the two cable-channel widths)
  //   strokeOpacity — 1 when omitted; lower for a line that should stay in
  //                 the background both on the dark preview and on a white
  //                 exported page
  //   level       — which lines cover which where they cross (higher is
  //                 drawn later, see inDrawOrder): 0 far below, 1 milled
  //                 from the underside (when omitted), 2 parts under the
  //                 tabletop or built into it (over their own pockets), 3 the tabletop's outline and through cuts,
  //                 4 milled from the top, 5 parts on top, 6 dimensions
  //
  // machining describes how a layer's contours should be cut, for anyone
  // reading the DXF on a CNC — not read or used by any geometry/export
  // code here (the DXF's own numbers stay the same regardless), it's
  // metadata the operator uses to set up the machine:
  //   side       — which face of the material to cut from: 'top' or
  //                'bottom' ('bottom' by default — most of this app's own
  //                geometry is drawn from the underside)
  //   depth      — cut depth in mm, or 'none' if this layer isn't milled
  //                at all (a schematic/reference layer)
  //   depthAnchor— what the depth is measured from: 'top' (from the
  //                material's top face), 'bottom' (from the face named in
  //                `side`), or 'center' (from the material's mid-plane,
  //                where the final depth is thickness/2 + depth). E.g.
  //                side='bottom', depth=5, depthAnchor='bottom' means "mill
  //                5mm deep, starting from the bottom face"; side='bottom',
  //                depth=0, depthAnchor='top' means "cut all the way
  //                through" (the bottom-side cut reaches the top face).
  //   millType   — 'pocket' (clear the whole enclosed area, e.g. a
  //                recess) or one of three contour-following modes,
  //                which only differ in how the cutter's own radius is
  //                compensated for a closed path (irrelevant for pockets
  //                and for open/reference lines):
  //                  'contour' — cut exactly along the path itself,
  //                              splitting the kerf between the two
  //                              sides (used when the exact line matters
  //                              more than which side stays which size)
  //                  'outside' — offset the toolpath outward, so the
  //                              piece inside the path ends up at its
  //                              full nominal size (e.g. the tabletop's
  //                              own silhouette — the panel itself must
  //                              come out true to size)
  //                  'inside'  — offset the toolpath inward, so the
  //                              opening inside the path ends up at its
  //                              full nominal size (e.g. a cutout whose
  //                              hole needs to fit an insert)
  //                  'raster'  — clear the whole area with parallel
  //                              passes 1 mm apart, from the side where
  //                              there is no material inward (see
  //                              TSLOT_ENTRY), then a finishing lap
  //                'contour' by default. These cutter-compensation
  //                settings aren't dialed in yet (values above are
  //                placeholders) — to be configured later.
  //   entry      — how the cutter goes down into the material (G-code
  //                export only), per layer:
  //                  'plunge' — straight down. Only for shallow work
  //                             (engraving), where a gentler entry buys
  //                             nothing. Any bit.
  //                  'zigzag' — ramps down at ~45 degrees while bouncing
  //                             back and forth over 1.25 tool diameters
  //                             (5 mm for the 4 mm bit) of the contour.
  //                             For narrow slots/grooves (cable channels)
  //                             where a spiral does not fit, and for
  //                             through cuts along the outline. Any bit.
  //                  'spiral' — goes down a little on every lap around the
  //                             contour (circles: a helix), at least ~10
  //                             degrees steep; a contour too long for that
  //                             is entered by zigzag instead. For holes,
  //                             counterbores and pockets; needs a bit that
  //                             can cut with its side while going down
  //                             (end mill, not a drill), and a pocket wide
  //                             enough for the bit to turn.
  //                'zigzag' when omitted.
  //   stages     — (millType 'raster') how many equal depth stages the
  //                area is cleared in; 2 = half the thickness at a time
  //   order      — layers with a higher `order` are cut after those with
  //                a lower one (0 when omitted), blind cuts and through cuts
  //                each among themselves: the T-slot comes after the
  //                silhouette, a channel's ramp after the pocket it starts in
  //   startDepth — (blind pockets) the floor of the shallower pocket this
  //                one deepens, read like `depth`: passes start there, not at
  //                the face; give it a higher `order` than that pocket's
  //   tool       — a bit from GCodeProfile's catalogue ('4x22') instead
  //                of the one picked by depth: a narrow pocket deeper than
  //                the short 4 mm bit reaches
  //   millType 'ramp' — a cable channel's sloped start (CABLE_CHANNEL_RAMP):
  //                no depth of its own, the entry carries it (see
  //                js/elements/logic/cable-channels.js)
  //   millType 'dip' — a cable channel's dip under a groove it crosses
  //                (CABLE_CHANNEL_DIP): gently down, along, gently up; no
  //                depth of its own, the entry carries it (same file)
  //   channelCrossing — (layer level) true: cable channels may cross this
  //                groove, passing under it in a dip (the light's groove)
  //   cnc        — (layer level, not inside `machining`) true: a layer
  //                that exists only for G-code, hidden everywhere else
  // DIMENSIONS has no `machining` — it's pure on-screen/on-paper
  // reference, never actually cut.
  //
  // Where things physically are, as the drawing shows it:
  //   orange solid — cut through (same as the tabletop's own silhouette)
  //   green, filled — milled into the top face
  //   amber dashed, filled — milled into the underside
  //   grey solid   — a part fixed right under the tabletop or built into it
  //                  (PHYSICAL)
  //   pale slate, dashed — a part further down, not touching it (PHYSICAL_BELOW)
  //   dark red, filled — a part lying on top, covering it (OUTLET_BLOCK_TOP)
  //   blue         — dimensions
  const registry = {
  // tabletop silhouette
  OUTLINE: { name: 'OUTLINE', color: 7,
    style: { stroke: '#ff8a3d', fillOpacity: 0, strokeWidth: 2, level: 3 } },

  // CNC-only layers (`cnc: true`): never drawn in the preview and never
  // written to DXF/SVG/PNG — they exist only so the G-code export can cut
  // the tabletop the way the shop does it, which differs from how it is
  // drawn: the silhouette is cut WITHOUT the T-slot, and the T-slot is cut
  // afterwards in two parts (see js/elements/logic/tabletop.js).
  //   OUTLINE_CNC  — the silhouette with the T-slot notches closed
  //   TSLOT_ENTRY  — the T-slot's stem (plus a bit of the base): cleared
  //                  by a raster in two depth stages, entered from the air
  //                  side, 1 mm of material per step
  //   TSLOT_CUT    — the T-slot's base, cut along its contour afterwards
  OUTLINE_CNC: { name: 'OUTLINE_CNC', color: 7, cnc: true,
    style: { stroke: '#ff8a3d', fillOpacity: 0 },
    machining: { side: 'bottom', depth: 0, depthAnchor: 'top', millType: 'outside', entry: 'zigzag' } },
  TSLOT_ENTRY: { name: 'TSLOT_ENTRY', color: 7, cnc: true,
    style: { stroke: '#ff8a3d', fillOpacity: 0 },
    machining: { side: 'bottom', depth: 0, depthAnchor: 'top', millType: 'raster', stages: 2, order: 1 } },
  TSLOT_CUT: { name: 'TSLOT_CUT', color: 7, cnc: true,
    style: { stroke: '#ff8a3d', fillOpacity: 0 },
    machining: { side: 'bottom', depth: 0, depthAnchor: 'top', millType: 'inside', entry: 'zigzag', order: 2, startAtMinXY: true } },

  // tabletop cutouts
  CUTOUT: { name: 'CUTOUT', color: 7,
    style: { stroke: '#ff8a3d', fillOpacity: 0, level: 3 },
    machining: { side: 'bottom', depth: 0, depthAnchor: 'top', millType: 'inside', entry: 'zigzag' } },

  // physical parts that are not part of the tabletop, for reference:
  // fixed right against its underside (or set into it)
  PHYSICAL: { name: 'PHYSICAL', color: 8,
    style: { stroke: '#808080', fillOpacity: 0, level: 2 } },

  // same, but further down and not touching the tabletop: the underframe's
  // feet on the floor, the PC in its holder, the tray on its brackets
  PHYSICAL_BELOW: { name: 'PHYSICAL_BELOW', color: 9,
    style: { stroke: '#7a93ad', fillOpacity: 0, strokeOpacity: 0.6, dashed: true, level: 0 } },

  // outlet block's own visible top face (the physical unit sits on top
  // of the panel here, unlike PHYSICAL above which is a shared reference
  // outline for several unrelated elements) — kept separate so
  // it has its own colour and is drawn over everything it covers.
  OUTLET_BLOCK_TOP: { name: 'OUTLET_BLOCK_TOP', color: 14,
    style: { stroke: '#b8242f', fillOpacity: 0.15, level: 5 } },

  // mounting holes — two fastener sizes (see Holes.KINDS in
  // js/core/holes.js), each with its own through-hole and counterbore
  // layer so a CAM tool can isolate cut paths per size without
  // inspecting geometry. depth/machining are placeholders (same as
  // before) pending real tool/production numbers.
  HOLE_A: { name: 'HOLE_A', color: 6,
    style: { stroke: '#b06fe0', fillOpacity: 0 },
    machining: { side: 'bottom', depth: 14, depthAnchor: 'bottom', millType: 'inside', entry: 'spiral' } },

  HOLE_A_CS: { name: 'HOLE_A_CS', color: 6,
    style: { stroke: '#b06fe0', fillOpacity: 0 },
    machining: { side: 'bottom', depth: 1.5, depthAnchor: 'bottom', millType: 'inside', entry: 'spiral' } },

  HOLE_B: { name: 'HOLE_B', color: 6,
    style: { stroke: '#8a4fc0', fillOpacity: 0 },
    machining: { side: 'bottom', depth: 10, depthAnchor: 'bottom', millType: 'pocket', entry: 'spiral' } },

  HOLE_B_CS: { name: 'HOLE_B_CS', color: 6,
    style: { stroke: '#8a4fc0', fillOpacity: 0 },
    machining: { side: 'bottom', depth: 0.7, depthAnchor: 'bottom', millType: 'pocket', entry: 'spiral' } },

  ENGRAVING: { name: 'ENGRAVING', color: 3,
    style: { stroke: '#4cc97c', fillOpacity: 0.15, level: 4 },
    machining: { side: 'top', depth: 0.5, depthAnchor: 'top', millType: 'pocket', entry: 'plunge' } },

  PHONESTAND: { name: 'PHONESTAND', color: 3,
    style: { stroke: '#4cc97c', fillOpacity: 0.15, level: 4 },
    machining: { side: 'top', depth: 11, depthAnchor: 'top', millType: 'pocket', entry: 'spiral' } },

  WIRELESS_POCKET: { name: 'WIRELESS_POCKET',  color: 4,
    style: { stroke: '#e0a84a', fillOpacity: 0.15, dashed: true },
    machining: { side: 'bottom', depth: 3, depthAnchor: 'top', millType: 'pocket', entry: 'spiral' } },

  USB_CHARGER_POCKET: { name: 'USB_CHARGER_POCKET', color: 4,
    style: { stroke: '#e0a84a', fillOpacity: 0.15, dashed: true },
    machining: { side: 'bottom', depth: 6, depthAnchor: 'center', millType: 'pocket', entry: 'spiral' } },

  // USB hub pocket of the 4usb variant (js/elements/usb-hub.js).
  // TODO: machining (depth etc.) not decided yet. Without `machining`
  // the layer is drawn and exported to DXF/SVG/PNG but not milled.
  USB_HUB_POCKET: { name: 'USB_HUB_POCKET', color: 4,
    style: { stroke: '#e0a84a', fillOpacity: 0.15, dashed: true } },

  // USB-C hub (variant standard): the whole pocket, the one drawn, and its
  // deeper parts on CNC-only layers. Depths from the mid-plane, so that the
  // board sits in the middle of the tabletop: 15.5 / 17 / 19 from the
  // bottom on a 30 mm one (the shop's HUB-TOP.tap, written for 30 mm),
  // 20.5 / 22 / 24 on a 40 mm one. 4 mm bit (the strip
  // under the ports is 7 wide), the long one: deeper than 4x17 reaches;
  // the middle (26 wide) with the 8 mm bit picked by depth (8x32 / 8x42),
  // as 24 on 40 mm is past the 4x22's flutes.
  // The deeper parts start from the whole pocket's floor (startDepth) and
  // are cut after it (order 1), like HUB-TOP.tap.
  USB_HUB_POCKET_15_5: { name: 'USB_HUB_POCKET_15_5', color: 4,
    style: { stroke: '#e0a84a', fillOpacity: 0.15, dashed: true },
    machining: { side: 'bottom', depth: 0.5, depthAnchor: 'center', millType: 'pocket', entry: 'spiral', tool: '4x22' } },
  // Recess for the oak lid that closes the hub from below: the pocket
  // 5 mm longer at each end, 5 mm short of the mid-plane like the board
  // (10 from the bottom on 30 mm, 15 on 40 mm), leaving 5.5 mm between the
  // lid and the hub's pocket floor; the lid is glued in along its sides.
  USB_HUB_LID: { name: 'USB_HUB_LID', color: 4,
    style: { stroke: '#e0a84a', fillOpacity: 0.15, dashed: true },
    machining: { side: 'bottom', depth: -5, depthAnchor: 'center', millType: 'pocket', entry: 'spiral' } },
  USB_HUB_POCKET_17: { name: 'USB_HUB_POCKET_17', color: 4, cnc: true,
    style: { stroke: '#e0a84a', fillOpacity: 0.15, dashed: true },
    machining: { side: 'bottom', depth: 2, startDepth: 0.5, depthAnchor: 'center', millType: 'pocket', entry: 'spiral', tool: '4x22', order: 1 } },
  USB_HUB_POCKET_19: { name: 'USB_HUB_POCKET_19', color: 4, cnc: true,
    style: { stroke: '#e0a84a', fillOpacity: 0.15, dashed: true },
    machining: { side: 'bottom', depth: 4, startDepth: 0.5, depthAnchor: 'center', millType: 'pocket', entry: 'spiral', order: 1 } },

  EMBEDED_USB_POCKET:  { name: 'EMBEDED_USB_POCKET',  color: 4,
    style: { stroke: '#e0a84a', fillOpacity: 0.15, dashed: true },
    machining: { side: 'bottom', depth: 12, depthAnchor: 'center', millType: 'pocket', entry: 'spiral' } },

  // JetDesk pult built into the front edge (js/elements/pult.js, variant
  // jetDeskEmbedded): the niche behind it for the cables, floor 7.5 mm
  // under the top face (32.5 deep on 40 mm, as in JDK1471701200), and
  // the slots for the nuts holding it, from the niche's floor down to
  // 3 mm under the top face, plunged like the shop's program (an 8 mm
  // slot leaves no room for a spiral)
  JETDESK_PULT_POCKET: { name: 'JETDESK_PULT_POCKET', color: 4,
    style: { stroke: '#e0a84a', fillOpacity: 0.15, dashed: true },
    machining: { side: 'bottom', depth: 7.5, depthAnchor: 'top', millType: 'pocket', entry: 'spiral' } },
  JETDESK_PULT_NUT: { name: 'JETDESK_PULT_NUT', color: 4,
    style: { stroke: '#e0a84a', fillOpacity: 0.3, dashed: true },
    machining: { side: 'bottom', depth: 3, startDepth: 7.5, depthAnchor: 'top', millType: 'pocket', entry: 'plunge', order: 1 } },

   // 4x4mm cable channel groove
  CABLE_CHANNEL_4:  { name: 'CABLE_CHANNEL_4',  color: 4,
    style: { stroke: '#e0a84a', fillOpacity: 0.15, strokeWidth: 1, dashed: true },
    machining: { side: 'bottom', depth: 4, depthAnchor: 'bottom', millType: 'pocket', entry: 'zigzag' } },

  // 5.5x5.5mm cable channel groove
  CABLE_CHANNEL_5_5:  { name: 'CABLE_CHANNEL_5_5',  color: 4,
    style: { stroke: '#e0a84a', fillOpacity: 0.15, strokeWidth: 1.5, dashed: true },
    machining: { side: 'bottom', depth: 5.5, depthAnchor: 'bottom', millType: 'pocket', entry: 'zigzag' } },

  // pocket for a cable connector along a channel (the USB-C hub's cable
  // and its extensions, cableNode.connectors, see
  // js/elements/logic/cable-channels.js): 12x6 connectors, 75x13 pocket
  CABLE_CHANNEL_CONNECTOR: { name: 'CABLE_CHANNEL_CONNECTOR', color: 4,
    style: { stroke: '#e0a84a', fillOpacity: 0.3, strokeWidth: 1, dashed: true },
    machining: { side: 'bottom', depth: 7, depthAnchor: 'bottom', millType: 'pocket', entry: 'spiral' } },

  // sloped start of a channel that leaves its source deeper than the
  // channel itself (cableNode.depth, see js/elements/logic/cable-channels.js)
  CABLE_CHANNEL_RAMP: { name: 'CABLE_CHANNEL_RAMP', color: 4, cnc: true,
    style: { stroke: '#e0a84a', fillOpacity: 0 },
    machining: { side: 'bottom', millType: 'ramp', order: 2, tool: '4x22' } },

  CABLE_POCKET: { name: 'CABLE_POCKET', color: 4,
    style: { stroke: '#e0a84a', fillOpacity: 0.15, strokeWidth: 1.5, dashed: true },
    machining: { side: 'bottom', depth: 15, depthAnchor: 'bottom', millType: 'pocket', entry: 'spiral' } },

  // where a channel passes under a groove (channelCrossing): the channel
  // deepened by the groove's own depth, sloping down to it and back up
  // (js/elements/logic/cable-channels.js); its contour is that stretch
  CABLE_CHANNEL_DIP: { name: 'CABLE_CHANNEL_DIP', color: 4,
    style: { stroke: '#e0a84a', fillOpacity: 0.45, strokeWidth: 1, dashed: true },
    machining: { side: 'bottom', millType: 'dip', order: 2, tool: '4x22' } },

  // 15.5 mm wide groove the light's 18 mm profile sits in (js/elements/light.js);
  // cable channels pass under it (channelCrossing)
  LIGHT_GROOVE: { name: 'LIGHT_GROOVE', color: 4, channelCrossing: true,
    style: { stroke: '#e0a84a', fillOpacity: 0.15, dashed: true },
    machining: { side: 'bottom', depth: 6, depthAnchor: 'bottom', millType: 'pocket', entry: 'zigzag' } },

  // pocket for the light's power supply (and the RGB controller), with room
  // for the wires (js/elements/light-psu.js): 20 mm on any tabletop
  LIGHT_PSU_POCKET: { name: 'LIGHT_PSU_POCKET', color: 4,
    style: { stroke: '#e0a84a', fillOpacity: 0.15, strokeWidth: 1.5, dashed: true },
    machining: { side: 'bottom', depth: 20, depthAnchor: 'bottom', millType: 'pocket', entry: 'spiral' } },

  // seat of the light's button set into the underside (js/elements/light-button.js):
  // Ø10, 22 deep
  LIGHT_BUTTON_HOLE: { name: 'LIGHT_BUTTON_HOLE', color: 4,
    style: { stroke: '#e0a84a', fillOpacity: 0.15, dashed: true },
    machining: { side: 'bottom', depth: 22, depthAnchor: 'bottom', millType: 'pocket', entry: 'spiral', tool: '4x22' } },

  // dimension lines — pure reference, never milled, so no `machining` at all
  DIMENSIONS: { name: 'DIMENSIONS', color: 1,
    style: { stroke: '#4d82ff', fillOpacity: 1, strokeWidth: 1, level: 6 } },
  };
  const all = () => Object.values(registry);
  // Returns undefined for an id not in the registry — deliberately NOT
  // falling back to OUTLINE (an earlier version did), since silently
  // reassigning unknown-layer geometry to a real layer would hide the
  // mistake instead of surfacing it. Callers that need a display name/
  // color for known-safe cases (e.g. always-valid literal layer names)
  // can still rely on the value being present; anything reading a
  // contour's own `layer` field (element-authored, so typos are possible)
  // must handle the undefined case — see RenderSVG's unknown-layer
  // handling for where that surfaces to the person.
  const get = (id) => registry[id];
  // Drawing entries from the lowest to the topmost (style.level), for the
  // preview and the SVG/PNG export. Entries of one level keep their order;
  // an unknown layer goes last so that the mistake stays visible.
  const levelOf = (id) => {
    const def = registry[id];
    if (!def || !def.style) return Infinity;
    return def.style.level ?? 1;
  };
  const inDrawOrder = (entries) => [...entries].sort((a, b) => {
    const la = levelOf(a.layer), lb = levelOf(b.layer);
    return la === lb ? 0 : la - lb;
  });
  return { registry, all, get, inDrawOrder };
})();
