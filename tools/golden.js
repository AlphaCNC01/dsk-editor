#!/usr/bin/env node
// ============================================================================
// golden — regression test of everything the app produces: opens every
// project of tests/golden/projects in the real app (headless Chrome/Edge)
// and compares the drawing, the dimensions, the layout checks and the
// G-code, byte for byte, with what is stored in tests/golden/expected.
//
//   node tools/golden.js                 compare, exit 1 on any difference
//   node tools/golden.js --update        store the current output as expected:
//                                        only after looking at the difference
//   node tools/golden.js --only <name>   just the cases whose name contains it
//   --orders                             the same over the real orders folder;
//                                        its expected output stays on this
//                                        machine (.golden-orders, gitignored)
//
// expected/<case>/drawing.txt has one contour per line, so `git diff` after
// --update shows which element moved and where; the programs are stored as
// they are exported. The repository is public: the projects here carry no
// order numbers and no comments.
// ============================================================================
const fs = require('fs');
const path = require('path');
const { openPage } = require('./lib/browser');
const { ROOT } = require('./lib/load-app');
const { orderProjects } = require('./lib/orders');

const args = process.argv.slice(2);
const update = args.includes('--update'), orders = args.includes('--orders');
const only = args.includes('--only') ? args[args.indexOf('--only') + 1] : null;
const GOLDEN = path.join(ROOT, 'tests', 'golden');
const EXPECTED = orders ? path.join(ROOT, '.golden-orders') : path.join(GOLDEN, 'expected');

// Runs in the page: { 'drawing.txt': text, '<program>.tap': text, ... }
const PAGE_OUTPUT = (project) => {
  const num = (v) => String(Math.round(v * 1e4) / 1e4 + 0);
  const line = (e) => `${e.layer} ${e.source ? e.source.key + (e.source.index != null ? ':' + e.source.index : '') : '-'} ` +
    e.contour.map(v => [v.x, v.y, v.bulge || 0].map(num).join(',')).join(' ');
  UI.applyProjectData({ ...project, values: { ...project.values, orderNumber: 'GOLDEN' } });
  const p = UI.readParams();
  const entries = Drawing.build(p), all = Drawing.build(p, true);
  const dims = Dimensions.build(p, entries);
  const { programs, warnings } = ExportGCode.buildPrograms(all, p, 'GOLDEN');
  const out = {};
  out['drawing.txt'] = [
    '# drawing', ...entries.map(line),
    '# cnc only', ...all.filter(e => Layers.get(e.layer).cnc).map(line),
    '# dimensions', ...dims.entries.map(line), ...dims.texts.map(t => `TEXT ${t.text} ${num(t.x)},${num(t.y)}`),
    '# checks', ...Validate.run(p, { frameArticle: project.values.frameArticle }).map(i => `${i.level} ${i.code} ${i.message}`),
    '# gcode', ...programs.map(g => g.filename), ...warnings,
  ].join('\n') + '\n';
  for (const f of ExportGCode.buildFiles(all, p, 'GOLDEN')) out[f.filename] = f.text;
  return out;
};

function cases(){
  const list = orders ? orderProjects() : fs.readdirSync(path.join(GOLDEN, 'projects')).filter(f => f.endsWith('.json')).sort()
    .map(f => ({ name: f.slice(0, -5), data: JSON.parse(fs.readFileSync(path.join(GOLDEN, 'projects', f), 'utf8')) }));
  return only ? list.filter(c => c.name.includes(only)) : list;
}

function readExpected(dir){
  if (!fs.existsSync(dir)) return null;
  return Object.fromEntries(fs.readdirSync(dir).map(f => [f, fs.readFileSync(path.join(dir, f), 'utf8')]));
}

// The first differing lines of two texts, to see at a glance what it is.
function firstDiffs(a, b, max = 3){
  const x = a.split('\n'), y = b.split('\n'), out = [];
  let count = 0;
  for (let i = 0; i < Math.max(x.length, y.length); i++) if (x[i] !== y[i]) {
    if (++count <= max) out.push(`      ${i + 1}: - ${String(x[i] ?? '').trim().slice(0, 150)}`, `      ${i + 1}: + ${String(y[i] ?? '').trim().slice(0, 150)}`);
  }
  return { count, out };
}

(async () => {
  const list = cases();
  if (!list.length) throw new Error('no cases');
  const page = await openPage(path.join(ROOT, 'index.html'), { wait: 2000 });
  let failed = 0, missing = 0;
  try {
    for (const { name, data } of list) {
      const dir = path.join(EXPECTED, name);
      const now = await page.evaluate(`(${PAGE_OUTPUT})(${JSON.stringify(data)})`);
      if (update) {
        fs.rmSync(dir, { recursive: true, force: true });
        fs.mkdirSync(dir, { recursive: true });
        for (const [f, text] of Object.entries(now)) fs.writeFileSync(path.join(dir, f), text);
        continue;
      }
      const was = readExpected(dir);
      if (!was) { missing++; console.log(`NEW  ${name}: nothing stored yet (--update)`); continue; }
      const bad = [...new Set([...Object.keys(was), ...Object.keys(now)])].filter(f => was[f] !== now[f]);
      if (!bad.length) { if (!orders) console.log(`ok   ${name}`); continue; }
      failed++;
      console.log(`FAIL ${name}`);
      for (const f of bad) {
        if (was[f] === undefined || now[f] === undefined) { console.log(`    ${f}: ${was[f] === undefined ? 'new file' : 'gone'}`); continue; }
        const d = firstDiffs(was[f], now[f]);
        console.log(`    ${f}: ${d.count} line(s) differ`, '\n' + d.out.join('\n'));
      }
    }
    if (page.errors.length) { failed++; console.log('page errors:\n  ' + page.errors.join('\n  ')); }
  } finally {
    await page.close();
  }
  console.log(update ? `${list.length} case(s) stored` : `\n${list.length} case(s), ${failed} failed${missing ? `, ${missing} not stored` : ''}`);
  process.exit(failed || missing ? 1 : 0);
})().catch(e => { console.error(e.message); process.exit(1); });
