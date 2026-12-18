// ============================================================================
// Underframe (подстолье) — placement logic. The leg geometry itself (one
// leg, per size variant) is data in js/elements/underframe.js; this file
// places it twice: the left leg as authored, the right leg mirrored across
// a vertical axis.
//
// Local coordinate convention of the data: (0,0) is the centre of the
// left leg's outer (left) edge, Y up. So:
//   - the left leg's origin sits underframeInsetH in from the tabletop's
//     left edge, the mirrored right leg's origin the same distance in from
//     the right edge;
//   - underframeShift moves both legs to the right (negative: left), the
//     frame's width stays;
//   - underframeInsetV shifts both vertically from the tabletop's centre
//     (positive = up).
// Not an embeddable list (there is one underframe per tabletop, chosen in
// the static "Подстолье" fieldset), hence no paramsKey on its data.
// ============================================================================
// Bottom of the strip the underframe is centred in: 0, or the corner cut's
// depth on a corner tabletop (see tabletopCornerCut in tabletop.js). The
// frame's centre line is then (underframeBaseY + H) / 2 + underframeInsetV;
// the big cable pocket follows it (element-managers.js).
function underframeBaseY(p){
  const cut = typeof tabletopCornerCut === 'function' ? tabletopCornerCut(p) : null;
  return cut ? cut.d : 0;
}

// How far in from the tabletop's left / right edge the frame's leg on that
// side stands, with the sideways shift. Parts that follow the underframe
// (pults, end USB, PC holder, ...) take their default place from it.
function underframeSideInset(p, side){
  return (p.underframeInsetH || 0) + (side === 'left' ? 1 : -1) * (p.underframeShift || 0);
}

Elements.register((() => {
  const variants = () => Elements.def('underframe').variants;

  function buildSide(data, centerX, centerY, mirrorX){
    return data.parts.map(({ verts, layer }) => {
      const v = mirrorX ? Geo.mirror(verts, 'vertical') : verts;
      return { contour: Geo.translate(v, centerX, centerY), layer, source: { key: 'underframe' } };
    });
  }

  function buildContours(p){
    if (!p.underframeType || p.underframeType === 'none') return [];
    const data = variants()[p.underframeType];
    if (!data) return [];
    if (data.corner) return buildCorner(p, data);
    // On a corner tabletop the frame stands in the shallow part, behind
    // the cut (as in the configurator): its centre line is that part's.
    const bounds = { minX: 0, minY: underframeBaseY(p), maxX: p.W, maxY: p.H };
    const leftPos = Elements.resolveInset('left', underframeSideInset(p, 'left'), p.underframeInsetV || 0, bounds);
    const rightPos = Elements.resolveInset('right', underframeSideInset(p, 'right'), p.underframeInsetV || 0, bounds);
    return [
      ...buildSide(data, leftPos.x, leftPos.y, false),
      ...buildSide(data, rightPos.x, rightPos.y, true),
    ];
  }

  // Frame width = distance between the legs' outer edges (each leg's
  // origin is on its outer edge, underframeInsetH in from the tabletop's
  // edge). Compared with the variant's frameWidthMin / frameWidthMax, the
  // range the frame's telescopic beams can be set to; a null limit is not
  // checked. Returns null without an underframe, else
  // { width, min, max, message } with message = null when it fits.
  function checkWidth(p){
    if (!p.underframeType || p.underframeType === 'none') return null;
    const data = variants()[p.underframeType];
    if (!data) return null;
    if (data.corner) return checkCornerArms(p, data);
    const width = p.W - 2 * (p.underframeInsetH || 0);
    const min = Number.isFinite(data.frameWidthMin) ? data.frameWidthMin : null;
    const max = Number.isFinite(data.frameWidthMax) ? data.frameWidthMax : null;
    const name = data.sku || p.underframeType;
    let message = null;
    if (min !== null && width < min) {
      message = `Рама ${name} не сдвигается уже ${min} мм, а нужно ${width} мм (на ${min - width} мм меньше). Уменьшите отступ подстолья или выберите другое.`;
    } else if (max !== null && width > max) {
      message = `Рама ${name} не раздвигается шире ${max} мм, а нужно ${width} мм (на ${width - max} мм больше). Увеличьте отступ подстолья или выберите другое.`;
    }
    return { width, min, max, message };
  }


  // ---- Corner frames (variant.corner: three legs, two arms at 90°) ----
  // The data is the frame assembled at reference arm lengths (cornerRef):
  // the corner leg's axis at (0,0), the arm along its top plate to +X
  // (shapes with part 'endX' = that arm's end leg), the other arm to −Y
  // (part 'endY'). Placed on the tabletop:
  //   - the corner leg stands on the left or right (cornerFrameLayout;
  //     blank = on the corner tabletop's deep part, else left);
  //   - the arm along the back edge runs on the frame's usual centre line
  //     ((underframeBaseY + H) / 2 + underframeInsetV), its end leg
  //     underframeInsetH in from the far end;
  //   - the side arm runs down the middle of the deep part (no deep part:
  //     as far from the side edge as the back arm is from the back edge),
  //     moved cornerFrameShift away from the side edge; its end leg
  //     cornerFrameInsetFront up from the front edge;
  //   - layout '...Side': the corner's top plate along the side arm
  //     instead of the back one (the frame assembles either way).
  function cornerGeometry(p){
    const layout = String(p.cornerFrameLayout || '');
    const cut = typeof tabletopCornerCut === 'function' ? tabletopCornerCut(p) : null;
    const side = layout.startsWith('right') ? 'right' : layout.startsWith('left') ? 'left'
      : (cut && cut.side === 'right' ? 'left' : cut ? 'right' : 'left');
    const plateAlongSide = layout.endsWith('Side');
    const yc = (underframeBaseY(p) + p.H) / 2 + (p.underframeInsetV || 0);
    // The deep part is the end the cut isn't at.
    const deep = cut && cut.side !== side ? p.W - cut.w : null;
    const fromSide = (deep !== null ? deep / 2 : p.H - yc) + (p.cornerFrameShift || 0);
    const xc = side === 'left' ? fromSide : p.W - fromSide;
    const insetFront = Number.isFinite(p.cornerFrameInsetFront) ? p.cornerFrameInsetFront : 50;
    const back = p.W - (p.underframeInsetH || 0) - fromSide;
    const sideArm = yc - insetFront;
    return { side, plateAlongSide, xc, yc, back, sideArm, insetFront };
  }

  function buildCorner(p, data){
    const g = cornerGeometry(p);
    const ref = data.cornerRef || { x: 0, y: 0 };
    const armX = g.plateAlongSide ? g.sideArm : g.back;
    const armY = g.plateAlongSide ? g.back : g.sideArm;
    const shift = { endX: [armX - ref.x, 0], endY: [0, -(armY - ref.y)] };
    const out = [];
    for (const s of data.shapes) {
      const [dx, dy] = shift[s.part] || [0, 0];
      for (const { verts, layer } of Shapes.toParts([s])) {
        let v = Geo.translate(verts, dx, dy);
        // Plate along the side arm: reflect across y = −x, (x, y) -> (−y, −x).
        if (g.plateAlongSide) v = Geo.mirror(Geo.rotate(v, -90), 'vertical');
        if (g.side === 'right') v = Geo.mirror(v, 'vertical');
        out.push({ contour: Geo.translate(v, g.xc, g.yc), layer, source: { key: 'underframe' } });
      }
    }
    return out;
  }

  // Both arms (axis of the corner leg to the end leg's outer edge) against
  // armRanges, either arm on either edge. { width: null, arms, ranges,
  // message }.
  function checkCornerArms(p, data){
    const g = cornerGeometry(p);
    const arms = { back: Math.round(g.back), side: Math.round(g.sideArm) };
    const ranges = data.armRanges || [];
    const name = [data.sku, data.supplierSku].filter(Boolean).join(' ') || p.underframeType;
    const fits = (len, r) => len >= r[0] && len <= r[1];
    let message = null;
    if (ranges.length === 2) {
      const ok = (fits(arms.back, ranges[0]) && fits(arms.side, ranges[1]))
        || (fits(arms.back, ranges[1]) && fits(arms.side, ranges[0]));
      if (!ok) {
        const r = ranges.map(x => `${x[0]}–${x[1]}`).join(' и ');
        message = `Рама ${name} не встаёт: луч вдоль задней кромки ${arms.back} мм, боковой ${arms.side} мм, а лучи раздвигаются ${r} мм (от пересечения осей лучей до края крайней опоры). Измените отступы или выберите другое подстолье.`;
      }
    }
    return { width: null, arms, ranges, min: null, max: null, message };
  }

  return { id: 'underframe', buildContours, checkWidth, cornerGeometry, get VARIANTS(){ return variants(); } };
})(), { after: 'tabletopOutline' });

// The underframe type <select> is static markup in index.html apart from
// its options, which are generated here from the variants' sku/label, so a
// new underframe size only needs adding to the data file. "Нет подстолья"
// stays static (it isn't a variant). Runs at load time, before
// app-render.js reads the select on first render.
// Default underframe on a fresh (never loaded) project: must be a variant key.
const UNDERFRAME_DEFAULT_TYPE = 'Rival-Home';

(function populateUnderframeTypeOptions(){
  const select = document.getElementById('underframeType');
  if (!select) return;
  const variants = Elements.def('underframe').variants;
  const previousValue = select.value; // 'none', the only static option
  for (const key of Object.keys(variants)) {
    if (select.querySelector(`option[value="${key}"]`)) continue; // don't duplicate on re-run
    const v = variants[key];
    const option = document.createElement('option');
    option.value = key;
    option.textContent = v.sku && v.label ? `${v.sku} — ${v.label}` : (v.label || v.sku || key);
    // Retired (hidden) variant: not offered in the list, but a project
    // that has it still selects and shows it.
    option.hidden = !!v.hidden;
    select.appendChild(option);
  }
  select.value = (previousValue && previousValue !== 'none') ? previousValue : UNDERFRAME_DEFAULT_TYPE;
})();
