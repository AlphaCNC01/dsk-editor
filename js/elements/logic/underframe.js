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
//   - underframeInsetV shifts both vertically from the tabletop's centre
//     (positive = up).
// Not an embeddable list (there is one underframe per tabletop, chosen in
// the static "Подстолье" fieldset), hence no paramsKey on its data.
// ============================================================================
Elements.register((() => {
  const variants = () => Elements.def('underframe').variants;

  function buildSide(data, centerX, centerY, mirrorX){
    return data.parts.map(({ verts, layer }) => {
      const v = mirrorX ? Geo.mirror(verts, 'vertical') : verts;
      return { contour: Geo.translate(v, centerX, centerY), layer };
    });
  }

  function buildContours(p){
    if (!p.underframeType || p.underframeType === 'none') return [];
    const data = variants()[p.underframeType];
    if (!data) return [];
    const bounds = { minX: 0, minY: 0, maxX: p.W, maxY: p.H };
    const leftPos = Elements.resolveInset('left', p.underframeInsetH || 0, p.underframeInsetV || 0, bounds);
    const rightPos = Elements.resolveInset('right', p.underframeInsetH || 0, p.underframeInsetV || 0, bounds);
    return [
      ...buildSide(data, leftPos.x, leftPos.y, false),
      ...buildSide(data, rightPos.x, rightPos.y, true),
    ];
  }

  return { id: 'underframe', buildContours, get VARIANTS(){ return variants(); } };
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
    select.appendChild(option);
  }
  select.value = (previousValue && previousValue !== 'none') ? previousValue : UNDERFRAME_DEFAULT_TYPE;
})();
