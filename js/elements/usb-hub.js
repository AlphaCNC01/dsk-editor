// ============================================================================
// Element: USB-C хаб (end-mounted USB-C hub, a kind of USB charger).
// Converted from the CorelDRAW drawing "USB-C hub.svg" (100 SVG units =
// 1mm). Two contours:
//   - the hub body itself (95.5 x 32mm, with its ports along the bottom
//     edge), on PHYSICAL, for reference only;
//   - the pocket it sits in (96 x 34mm, with corner reliefs), including
//     the 10mm-wide plug section on its right side that narrows to 5mm
//     (the start of the cable channel), on USB_HUB_POCKET.
// The drawing's cubic Bezier curves were fitted with bulge arcs (max error
// 0.0074mm); the true arcs in it (corner reliefs) come out exact.
//
// Same mounting as the end-mounted USB charger (usb-charger.js): SVG is
// Y-down, so the shapes were flipped to Y-up (and their winding reversed
// to stay CCW), and the local origin (0,0) is placed on the pocket's
// bottom edge, which is the tabletop's own edge. The ports overhang that
// edge by 1.25mm. Placing the origin at the tabletop's bottom edge (insetY=0
// from a bottom anchor) gives that overhang with no position adjustment.
//
// The drawing also had a 5mm channel from the plug section to a small
// cable pocket. That channel is not part of this element: it's left to
// the cable-channel routing (see cable-channels.js), not wired up yet.
// ============================================================================
const USB_HUB_VARIANTS = registerSimpleEmbeddable({
  id: 'usbHub',
  paramsKey: 'usbHubs',
  defaultVariant: 'standard',
  variants: {
    standard: {
      sku: 'USB-HUB',
      label: 'USB-C хаб',
      supplierSku: '',
      supplierMark: '',
      parts: [
      { verts: [{x:47.75,y:33.75,bulge:0}, {x:-47.75,y:33.75,bulge:0}, {x:-47.75,y:1.75,bulge:0}, {x:-43.25,y:1.75,bulge:0}, {x:-43.25,y:-1.25,bulge:0}, {x:-29.75,y:-1.25,bulge:0}, {x:-29.75,y:1.75,bulge:0}, {x:-20.75,y:1.75,bulge:0}, {x:-20.75,y:-1.25,bulge:0}, {x:-7.25,y:-1.25,bulge:0}, {x:-7.25,y:1.75,bulge:0}, {x:1,y:1.75,bulge:0}, {x:1,y:0.25,bulge:0}, {x:3.75,y:0.25,bulge:0}, {x:3.75,y:-1.25,bulge:0}, {x:12.75,y:-1.25,bulge:0}, {x:12.75,y:0.25,bulge:0}, {x:15.5,y:0.25,bulge:0}, {x:15.5,y:1.75,bulge:0}, {x:23.5,y:1.75,bulge:0}, {x:23.5,y:0.25,bulge:0}, {x:26.25,y:0.25,bulge:0}, {x:26.25,y:-1.25,bulge:0}, {x:35.25,y:-1.25,bulge:0}, {x:35.25,y:0.25,bulge:0}, {x:38,y:0.25,bulge:0}, {x:38,y:1.75,bulge:0}, {x:47.75,y:1.75,bulge:0}], layer: 'PHYSICAL' },
      { verts: [{x:-48,y:34,bulge:0.4142}, {x:-50.5,y:31.5,bulge:0.4142}, {x:-48,y:29,bulge:0}, {x:-48,y:5,bulge:0.4142}, {x:-50.5,y:2.5,bulge:0.4142}, {x:-48,y:0,bulge:0}, {x:48,y:0,bulge:0.122}, {x:49.1742,y:0.2929,bulge:0.3544}, {x:50.416,y:3.1029,bulge:0.354}, {x:48,y:5,bulge:0}, {x:48,y:8.6716,bulge:-0.1981}, {x:48.5858,y:10.0858,bulge:-0.0887}, {x:50.2799,y:11.317,bulge:-0.1111}, {x:52.3211,y:11.75,bulge:0}, {x:63.5499,y:11.75,bulge:0.0936}, {x:65.4496,y:12.1406,bulge:0.0301}, {x:67.2258,y:13,bulge:-0.0303}, {x:69.0043,y:13.8594,bulge:-0.0934}, {x:70.9106,y:14.25,bulge:0}, {x:72.8977,y:14.25,bulge:0}, {x:72.8977,y:19.25,bulge:0.0022}, {x:71.4047,y:19.2353,bulge:-0.0324}, {x:70.34,y:19.2805,bulge:-0.0557}, {x:69.3434,y:19.5199,bulge:-0.0308}, {x:68.0549,y:20.0877,bulge:0.0118}, {x:65.8739,y:21.1859,bulge:0.1012}, {x:63.6277,y:21.7494,bulge:0}, {x:53.0398,y:21.75,bulge:-0.0378}, {x:51.3822,y:21.8491,bulge:-0.0755}, {x:50.1962,y:22.2017,bulge:-0.0644}, {x:49.172,y:22.891,bulge:-0.0198}, {x:48,y:24,bulge:0}, {x:48,y:29,bulge:0.4142}, {x:50.5,y:31.5,bulge:0.4142}, {x:48,y:34,bulge:0}], layer: 'USB_HUB_POCKET' },
    ],
    // Cable-channel node, in this element's own local space: the center
    // of the plug section's narrow (5mm) end, exit direction +X (to the
    // right, as in the drawing).
    // TODO: no channel is routed from here yet. Channel width/layer is
    // still to be decided (the drawing has 5mm; the existing layers are
    // CABLE_CHANNEL_4 and CABLE_CHANNEL_5_5). To wire it up, add
    // `cableTargetLabel` to usbHubMgr in element-managers.js and a
    // routeToChosenTarget call in cable-channels.js.
    cableNode: { x: 72.8977, y: 16.75, dir: { x: 1, y: 0 } } },
  },
});
