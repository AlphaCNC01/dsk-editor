#!/usr/bin/env node
// ============================================================================
// app-fingerprint — opens the real app (index.html) headless, builds a
// project with every variant of every element placed once, and prints
// everything derived from it as JSON: drawing contours, dimensions, G-code
// moves, plus any console errors. Two fingerprints (e.g. before/after a
// refactor) can be diffed to prove the app's output didn't change:
//   node tools/app-fingerprint.js [rootDir] > out.json
// ============================================================================
const path = require('path');
const { openPage } = require('./lib/browser');

const root = path.resolve(process.argv[2] || path.join(__dirname, '..'));

const SCRIPT = `(() => {
  const r = (n) => Math.round(n * 1e4) / 1e4;
  const contour = (c) => c.map(v => [r(v.x), r(v.y), r(v.bulge || 0)]);
  const base = UI.buildProjectData();
  const instances = {};
  for (const el of Elements.all()) {
    if (!el.paramsKey) continue;
    instances[el.paramsKey] = Object.keys(el.VARIANTS).map((type, i) => ({
      type, anchor: 'center', insetX: -600 + 150 * i, insetY: 0, rotation: 0, mirror: 'none',
    }));
  }
  const out = {};
  for (const uf of ['none', ...Object.keys(Elements.all().find(e => e.id === 'underframe').VARIANTS)]) {
    UI.applyProjectData({ ...base, values: { ...base.values, underframeType: uf, rectW: '2000', rectH: '1000' },
      instances: { ...base.instances, ...instances } });
    const p = UI.readParams();
    const drawing = Drawing.build(p).map(e => [e.layer, contour(e.contour)]);
    const dims = Dimensions.build(p);
    const g = ExportGCode.buildPrograms(Drawing.build(p, true), p, 'X');
    out[uf] = {
      drawing,
      dims: dims.entries.map(e => [e.layer, contour(e.contour)]).concat(dims.texts.map(t => [t.text, r(t.x), r(t.y)])),
      gcode: g.programs.map(pr => [pr.filename, pr.moves.length, JSON.stringify(pr.moves).length]),
      gcodeMoves: g.programs.map(pr => pr.moves),
      warnings: g.warnings,
      sections: [...document.querySelectorAll('#controls legend, #controls .section-title, #controls h3')].map(x => x.textContent.trim()),
      svgPaths: document.querySelectorAll('#stage path').length,
    };
  }
  return out;
})()`;

(async () => {
  const page = await openPage(path.join(root, 'index.html'), { wait: 2500 });
  try {
    const result = await page.evaluate(SCRIPT);
    console.log(JSON.stringify({ errors: page.errors, result }, null, 1));
  } finally {
    await page.close();
  }
})().catch(e => { console.error(e); process.exit(1); });
