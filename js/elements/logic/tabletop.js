// Fixed depths for the top notch shapes, per spec: rectangle is 30mm tall;
// the inverted-T's stem and base are each 20mm tall. Lives at module scope
// (not inside the tabletopOutline element below) because the cable-channel
// element also needs T_STEM_H/T_BASE_H to find the T-slot's own entry
// points, without duplicating these numbers.
const RECT_NOTCH_H = 30;
const T_STEM_H = 20, T_STEM_W = 30, T_BASE_H = 20;

// The T-slot notch's own two candidate cable-channel entry points: the
// midpoint of the base's bottom edge, on the left arm and the right arm
// (baseL_bot–baseL_top / baseR_bot–baseR_top from buildTopNotchCorners
// below, but only the two points a channel would actually enter through —
// the horizontal base's own bottom edge is where a channel milled from
// underneath reaches the through-slot). Returns null if the given notch
// isn't a T-slot. The cable-channel element picks whichever of the two is
// closer to its own source point, per instance.
//
// `topNotches` is a LIST now (see buildTopNotchCorners below) — each
// T-slot instance in the list gets its own independent pair of entry
// points, indexed the same way cablePocket instances are ('tslot:<n>',
// 0-based in the list's own order — see cable-channels.js).
function tSlotEntryPoints(notch, W){
  if (!notch || notch.type !== 'tslot' || !(notch.width > 0)) return null;
  const cx = W/2 + (notch.offset || 0);
  const y = notch.__H - T_STEM_H - T_BASE_H/2; // vertical midpoint of the base arm, well inside the slot
  // Exit direction runs along the base arm itself (horizontal), away from
  // center — a channel entering here runs along the slot rather than
  // straight into its side wall.
  return {
    left:  { x: cx - notch.width/2, y, dir: { x: -1, y: 0 } },
    right: { x: cx + notch.width/2, y, dir: { x: 1, y: 0 } },
  };
}

// Resolves every 'tslot'-type entry in `topNotches` (in list order) into
// its own entry-point pair, skipping any non-T-slot / zero-width entries.
// This is what cable-channels.js indexes into for a 'tslot:<n>' target —
// `n` counts only among T-slot notches, same convention as
// 'bigPocket:<n>'/'smallPocket:<n>' counting only among their own type.
function allTSlotEntryPoints(p){
  const { W, H, topNotches } = p;
  return (topNotches || [])
    .map(notch => tSlotEntryPoints({ ...notch, __H: H }, W))
    .filter(Boolean);
}

// Corner tabletop (shape 'corner', as in the deskos.ru configurator): a
// rectangle w x d cut out of the front edge (y = 0) at the right or left
// end, leaving an L. p.cornerCut = { side, w, d } (see readParams in
// app-render.js). Returns the cut with its x range, or null when the
// tabletop isn't corner or the cut doesn't fit (then it is drawn as a plain
// rectangle, as the configurator does).
function tabletopCornerCut(p){
  const c = p && p.cornerCut;
  if (!c || !(c.w > 0) || !(c.d > 0) || !(c.w < p.W) || !(c.d < p.H)) return null;
  const right = c.side !== 'left';
  return { side: right ? 'right' : 'left', w: c.w, d: c.d, x0: right ? p.W - c.w : 0, x1: right ? p.W : c.w };
}

// Trapezoid tabletop (shape 'trapezoid'): both back corners cut off at a
// slant, the same on the left and right — w along the back edge, d along
// the side. p.trapCut = { w, d, r } (see readParams in app-render.js), r
// rounds the four corners the cuts leave. Returns null when the tabletop
// isn't a trapezoid or the cuts don't fit (then it is drawn without them).
function tabletopTrapCut(p){
  const c = p && p.trapCut;
  if (!c || !(c.w > 0) || !(c.d > 0) || !(2 * c.w < p.W) || !(c.d < p.H)) return null;
  return { w: c.w, d: c.d, r: c.r || 0 };
}

// Where the front edge is at a given x: 0, or the cut's depth over a
// corner cut. Parts that sit on the front edge (pults, end USB chargers,
// hubs, ...) default to it.
function tabletopFrontY(p, x){
  const cut = tabletopCornerCut(p);
  return cut && x > cut.x0 && x < cut.x1 ? cut.d : 0;
}

// ============================================================================
// Element: Tabletop outline (rectangle + optional bottom trapezoid notch +
// optional top notch).
// ============================================================================
Elements.register((() => {
  // One notch's own corners, in the same right-to-left winding order the
  // old single-notch code used (the top edge itself is walked right to
  // left — from TR toward TL — so each notch's own corners must run
  // right-arm-down, across the bottom, left-arm-up, matching that
  // direction; see buildContours' own corners array below).
  function oneNotchCorners(notch, W){
    const { type, width, offset, r } = notch;
    if (!(width > 0)) return [];
    const cx = W/2 + (offset || 0);
    if (type === 'rect') {
      const topR = [cx + width/2, notch.__H];
      const botR = [cx + width/2, notch.__H - RECT_NOTCH_H];
      const botL = [cx - width/2, notch.__H - RECT_NOTCH_H];
      const topL = [cx - width/2, notch.__H];
      return [
        { pt: topR, r }, { pt: botR, r },
        { pt: botL, r }, { pt: topL, r },
      ];
    }
    if (type === 'tslot') {
      const H = notch.__H;
      const stemR_top = [cx + T_STEM_W/2, H];
      const stemR_bot = [cx + T_STEM_W/2, H - T_STEM_H];
      const baseR_top = [cx + width/2, H - T_STEM_H];
      const baseR_bot = [cx + width/2, H - T_STEM_H - T_BASE_H];
      const baseL_bot = [cx - width/2, H - T_STEM_H - T_BASE_H];
      const baseL_top = [cx - width/2, H - T_STEM_H];
      const stemL_bot = [cx - T_STEM_W/2, H - T_STEM_H];
      const stemL_top = [cx - T_STEM_W/2, H];
      return [
        { pt: stemR_top, r }, { pt: stemR_bot, r },
        { pt: baseR_top, r }, { pt: baseR_bot, r },
        { pt: baseL_bot, r }, { pt: baseL_top, r },
        { pt: stemL_bot, r }, { pt: stemL_top, r },
      ];
    }
    return [];
  }

  // ------------------------------------------------------------------
  // The tabletop is a BASE SHAPE minus a list of CUTOUTS.
  //
  //   base shape — the rectangle W x H with its own corner radii (rBottom
  //                at the bottom, rTop at the top), or the corner
  //                tabletop's L (see tabletopCornerCut above), or the
  //                trapezoid (tabletopTrapCut).
  //   cutouts    — each is a polygon of {pt, r} corners whose "mouth"
  //                vertices lie exactly ON the base shape's edge: the
  //                bottom trapezoid notch, and every top notch (T-slot or
  //                rectangular). `r` is the fillet radius of that corner.
  //
  // The subtraction is done on the SHARP polygons (ClipperLib is exact for
  // straight edges — integers, scale 1000), then every vertex of the result
  // gets the radius it had in its source polygon (found by position), and
  // the whole thing goes through Geo.roundedPolygon as before. So the
  // fillets where a cutout meets the edge come out exactly as when the
  // cutout was part of one hand-built corner list, and overlapping cutouts
  // now simply merge instead of producing a self-intersecting contour.
  // ------------------------------------------------------------------
  function baseShapeCorners(p){
    const { W, H, rTop, rBottom, rNotch } = p;
    // Corner tabletop: an L. Every convex front corner takes rBottom, the
    // inner one rNotch — the same corners and radii as the configurator.
    const cut = tabletopCornerCut(p);
    if (cut && cut.side === 'right') return [
      { pt: [0, 0], r: rBottom }, { pt: [cut.x0, 0], r: rBottom },
      { pt: [cut.x0, cut.d], r: rNotch }, { pt: [W, cut.d], r: rBottom },
      { pt: [W, H], r: rTop },    { pt: [0, H], r: rTop },
    ];
    if (cut) return [
      { pt: [0, cut.d], r: rBottom }, { pt: [cut.x1, cut.d], r: rNotch },
      { pt: [cut.x1, 0], r: rBottom }, { pt: [W, 0], r: rBottom },
      { pt: [W, H], r: rTop },    { pt: [0, H], r: rTop },
    ];
    const trap = tabletopTrapCut(p);
    if (trap) return [
      { pt: [0, 0], r: rBottom }, { pt: [W, 0], r: rBottom },
      { pt: [W, H - trap.d], r: trap.r }, { pt: [W - trap.w, H], r: trap.r },
      { pt: [trap.w, H], r: trap.r },     { pt: [0, H - trap.d], r: trap.r },
    ];
    return [
      { pt: [0, 0], r: rBottom }, { pt: [W, 0], r: rBottom },
      { pt: [W, H], r: rTop },    { pt: [0, H], r: rTop },
    ];
  }

  // Each cutout: { corners, tslot (the notch itself when it is a T-slot) }.
  function cutoutPolygons(p){
    const { W, H, topNotches, rNotch, notchOn, notchH, notchBottom, notchTop, notchShift } = p;
    const out = [];
    if (notchOn && !tabletopCornerCut(p) && notchH > 0 && notchBottom > 0) {
      const cx = W/2 + (notchShift || 0);
      out.push({ corners: [
        { pt: [cx - notchBottom/2, 0], r: rNotch }, { pt: [cx - notchTop/2, notchH], r: rNotch },
        { pt: [cx + notchTop/2, notchH], r: rNotch }, { pt: [cx + notchBottom/2, 0], r: rNotch },
      ], source: { key: 'shape' } });
    }
    (topNotches || []).forEach((notch, index) => {
      if (notch.type === 'none' || !(notch.width > 0)) return;
      const corners = oneNotchCorners({ ...notch, __H: H }, W);
      if (corners.length) out.push({ corners, tslot: notch.type === 'tslot' ? notch : null, source: { key: 'topNotches', index } });
    });
    return out;
  }

  const CLIP_SCALE = 1000;
  const keyOf = (x, y) => Math.round(x * CLIP_SCALE) + ',' + Math.round(y * CLIP_SCALE);

  // Base minus cutouts, as rounded-polygon corner lists (one per resulting
  // outline; normally exactly one, counter-clockwise).
  function subtractCutouts(base, cutouts){
    const radii = new Map();
    const note = list => list.forEach(c => radii.set(keyOf(c.pt[0], c.pt[1]), c.r));
    note(base);
    cutouts.forEach(note); // a cutout's own corner radius wins on a shared point
    const toPath = list => list.map(c => ({ X: Math.round(c.pt[0] * CLIP_SCALE), Y: Math.round(c.pt[1] * CLIP_SCALE) }));
    const clipper = new ClipperLib.Clipper();
    clipper.AddPath(toPath(base), ClipperLib.PolyType.ptSubject, true);
    cutouts.forEach(c => clipper.AddPath(toPath(c), ClipperLib.PolyType.ptClip, true));
    const solution = [];
    clipper.Execute(ClipperLib.ClipType.ctDifference, solution, ClipperLib.PolyFillType.pftNonZero, ClipperLib.PolyFillType.pftNonZero);
    return solution.map(path => {
      let pts = path.map(q => ({ x: q.X / CLIP_SCALE, y: q.Y / CLIP_SCALE, r: radii.get(q.X + ',' + q.Y) || 0 }));
      let area = 0;
      pts.forEach((q, i) => { const w = pts[(i + 1) % pts.length]; area += q.x * w.y - w.x * q.y; });
      if (area < 0) pts.reverse();                       // counter-clockwise
      // Start at the vertex nearest the origin (bottom-left), like the
      // hand-built list did.
      let start = 0;
      pts.forEach((q, i) => { if (q.x + q.y < pts[start].x + pts[start].y - 1e-9) start = i; });
      pts = pts.slice(start).concat(pts.slice(0, start));
      return pts.map(q => ({ pt: [q.x, q.y], r: q.r }));
    });
  }

  // How the shop cuts a T-slot (see the CNC layers in layers.js): the
  // silhouette first WITHOUT the slot, then the slot in two parts —
  //   entry: the stem plus the strip of the base right behind it, as one
  //          region reaching MOUTH_MARGIN out into the air past the table
  //          edge, so the cutter can come in from where there is no
  //          material and eat 1 mm per raster step inward;
  //   cut:   the base, along its own contour.
  // Both are the REMOVED shape (T-slot with the same fillets the drawn
  // outline gets at its corners), not the drawn outline itself.
  const MOUTH_MARGIN = 20;
  function tSlotEntryRegion(notch, p){
    const { W, H } = p;
    const r = notch.r || 0, cx = W/2 + (notch.offset || 0);
    const half = Math.min(T_STEM_W/2 + r + 2, notch.width/2); // strip across the base
    const sh = T_STEM_W/2, yJ = H - T_STEM_H, yF = H - T_STEM_H - T_BASE_H;
    return Geo.roundedPolygon([
      { pt: [cx - half, H + MOUTH_MARGIN], r: 0 }, { pt: [cx - half, H], r: 0 },
      { pt: [cx - sh, H], r }, { pt: [cx - sh, yJ], r },
      { pt: [cx - half, yJ], r: 0 }, { pt: [cx - half, yF], r: 0 },
      { pt: [cx + half, yF], r: 0 }, { pt: [cx + half, yJ], r: 0 },
      { pt: [cx + sh, yJ], r }, { pt: [cx + sh, H], r },
      { pt: [cx + half, H], r: 0 }, { pt: [cx + half, H + MOUTH_MARGIN], r: 0 },
    ]);
  }
  function tSlotBaseContour(notch, p){
    const { W, H } = p;
    const r = notch.r || 0, cx = W/2 + (notch.offset || 0);
    const yJ = H - T_STEM_H, yF = H - T_STEM_H - T_BASE_H;
    return Geo.roundedPolygon([
      { pt: [cx - notch.width/2, yJ], r }, { pt: [cx - notch.width/2, yF], r },
      { pt: [cx + notch.width/2, yF], r }, { pt: [cx + notch.width/2, yJ], r },
    ]);
  }

  function buildContours(p){
    const base = baseShapeCorners(p), cutouts = cutoutPolygons(p);
    const parts = [];
    const source = { key: 'tabletop' };
    // As drawn: every cutout subtracted.
    for (const corners of subtractCutouts(base, cutouts.map(c => c.corners)))
      parts.push({ contour: Geo.roundedPolygon(corners), layer: 'OUTLINE', source });
    // For the machine: T-slots stay closed, they are cut separately below.
    for (const corners of subtractCutouts(base, cutouts.filter(c => !c.tslot).map(c => c.corners)))
      parts.push({ contour: Geo.roundedPolygon(corners), layer: 'OUTLINE_CNC', source });
    for (const { tslot, source } of cutouts) {
      if (!tslot) continue;
      // Direction the cutter advances into the table: away from the edge
      // the slot opens on (the top edge: straight down), or a given angle
      // (degrees, counter-clockwise from +X) when the slot sets one.
      const a = Number.isFinite(tslot.entryAngle) ? tslot.entryAngle * Math.PI / 180 : -Math.PI / 2;
      parts.push({ contour: tSlotEntryRegion(tslot, p), layer: 'TSLOT_ENTRY', entryDir: { x: Math.cos(a), y: Math.sin(a) }, source });
      parts.push({ contour: tSlotBaseContour(tslot, p), layer: 'TSLOT_CUT', source });
    }
    return parts;
  }

  // The material each cutout removes (sharp corners), with the form part
  // it comes from: the ergo notch, the corner cut and the trapezoid's
  // slanted cuts ('shape'), each top notch ('topNotches', index). They are air in the drawing, so the
  // preview's click-to-select finds them here rather than in the contours.
  function cutoutRegions(p){
    const sharp = corners => Geo.roundedPolygon(corners.map(c => ({ pt: c.pt, r: 0 })));
    const out = cutoutPolygons(p).map(c => ({ contour: sharp(c.corners), source: c.source }));
    const cut = tabletopCornerCut(p);
    if (cut) out.push({ source: { key: 'shape' }, contour: sharp([
      { pt: [cut.x0, 0] }, { pt: [cut.x1, 0] }, { pt: [cut.x1, cut.d] }, { pt: [cut.x0, cut.d] },
    ]) });
    const trap = tabletopTrapCut(p);
    if (trap) {
      const { W, H } = p;
      out.push({ source: { key: 'shape' }, contour: sharp([{ pt: [0, H - trap.d] }, { pt: [trap.w, H] }, { pt: [0, H] }]) });
      out.push({ source: { key: 'shape' }, contour: sharp([{ pt: [W, H - trap.d] }, { pt: [W, H] }, { pt: [W - trap.w, H] }]) });
    }
    return out;
  }

  return { id: 'tabletopOutline', buildContours, cutoutRegions };
})());
