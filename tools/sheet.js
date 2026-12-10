#!/usr/bin/env node
// ============================================================================
// sheet — the drawing sheet of an element variant (js/core/element-sheet.js),
// the same one the geometry editor shows on its «Чертёж» tab.
//
//   node tools/sheet.js                          list elements and variants
//   node tools/sheet.js <element> [variant] [-o out.svg|out.dxf|out.png]
//     [--format A4|A3] [--orientation landscape|portrait] [--scale 1:2]
//
// Without -o the SVG goes to stdout. A .png is rendered by headless
// Chrome/Edge (tools/lib/browser.js) at 8 px/mm, so the sheet can be
// looked at without opening the editor.
// ============================================================================
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { loadApp, ROOT } = require('./lib/load-app');

const args = process.argv.slice(2);
const flags = {};
const pos = [];
for (let i = 0; i < args.length; i++) {
  if (args[i].startsWith('-')) flags[args[i].replace(/^-+/, '')] = args[++i];
  else pos.push(args[i]);
}

const { context, get } = loadApp();
for (const rel of ['js/export/dxf.js', 'js/core/element-sheet.js']) {
  vm.runInContext(fs.readFileSync(path.join(ROOT, rel), 'utf8'), context, { filename: rel });
}
const Elements = get('Elements');
const ElementSheet = get('ElementSheet');

const defs = Elements.allDefs();
if (!pos.length) {
  for (const d of defs) console.log(`${d.id}: ${Object.keys(d.variants).join(', ')}`);
  process.exit(0);
}
const def = defs.find(d => d.id === pos[0]);
if (!def) { console.error(`Нет элемента «${pos[0]}». Есть: ${defs.map(d => d.id).join(', ')}`); process.exit(1); }
const vk = pos[1] || def.defaultVariant || Object.keys(def.variants)[0];
const variant = def.variants[vk];
if (!variant) { console.error(`Нет варианта «${vk}». Есть: ${Object.keys(def.variants).join(', ')}`); process.exit(1); }

function parseScale(t){
  if (!t) return 'auto';
  const m = /^(\d+(?:[.,]\d+)?):(\d+(?:[.,]\d+)?)$/.exec(t);
  if (!m) { console.error('Масштаб пишется как 1:2 или 2:1'); process.exit(1); }
  return parseFloat(m[1].replace(',', '.')) / parseFloat(m[2].replace(',', '.'));
}

const sheet = ElementSheet.build(variant, {
  element: def.id, variantKey: vk,
  format: flags.format || 'auto', orientation: flags.orientation || 'auto', scale: parseScale(flags.scale),
});
const out = flags.o || flags.out;
const svg = ElementSheet.toSVG(sheet);

async function png(file){
  const { openPage } = require('./lib/browser');
  const PX = 8; // px per mm
  const w = Math.round(sheet.paper.w * PX), h = Math.round(sheet.paper.h * PX);
  const tmp = path.join(os.tmpdir(), `dsk-sheet-${process.pid}.html`);
  fs.writeFileSync(tmp, `<!DOCTYPE html><html><body style="margin:0;overflow:hidden">${svg.replace(/width="[^"]*mm" height="[^"]*mm"/, `width="${w}" height="${h}"`)}</body></html>`);
  const page = await openPage(tmp, { wait: 800 });
  try {
    await page.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
    const r = await page.send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: w, height: h, scale: 1 } });
    fs.writeFileSync(file, Buffer.from(r.result.data, 'base64'));
  } finally {
    await page.close();
    fs.rmSync(tmp, { force: true });
  }
}

(async () => {
  if (!out) { process.stdout.write(svg); return; }
  if (/\.dxf$/i.test(out)) fs.writeFileSync(out, ElementSheet.toDXF(sheet));
  else if (/\.png$/i.test(out)) await png(out);
  else fs.writeFileSync(out, svg);
  console.error(`${def.id}/${vk}: ${sheet.paper.format} ${sheet.paper.orientation === 'portrait' ? 'книжный' : 'альбомный'}, ${sheet.scaleText} → ${out}`);
})().catch(e => { console.error(e.message); process.exit(1); });
