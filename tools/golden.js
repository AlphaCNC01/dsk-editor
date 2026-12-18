#!/usr/bin/env node
// ============================================================================
// golden — regression test of everything the app produces: takes every
// project of tests/golden/projects through the app twice, in Node and in the
// real page (headless Chrome/Edge), and compares the drawing, the dimensions, the layout checks and the
// G-code with what is stored in tests/golden/expected (byte for byte; in
// the programs a number may differ by its last digit, see sameLine).
//
//   node tools/golden.js                 compare, exit 1 on any difference
//   node tools/golden.js --update        store the current output as expected:
//                                        only after looking at the difference
//   node tools/golden.js --only <name>   just the cases whose name contains it
//   --node                               only in Node: quick, no browser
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
const { ROOT, loadHeadless } = require('./lib/load-app');
const { orderProjects } = require('./lib/orders');

const args = process.argv.slice(2);
const update = args.includes('--update'), orders = args.includes('--orders');
const nodeOnly = args.includes('--node');
const only = args.includes('--only') ? args[args.indexOf('--only') + 1] : null;
const GOLDEN = path.join(ROOT, 'tests', 'golden');
const EXPECTED = orders ? path.join(ROOT, '.golden-orders') : path.join(GOLDEN, 'expected');

// Runs in the app, in the page (through the form) or in Node: { 'drawing.txt': text, '<program>.tap': text, ... }
const OUTPUT = (project) => {
  const num = (v) => String(Math.round(v * 1e4) / 1e4 + 0);
  const line = (e) => `${e.layer} ${e.source ? e.source.key + (e.source.index != null ? ':' + e.source.index : '') : '-'} ` +
    e.contour.map(v => [v.x, v.y, v.bulge || 0].map(num).join(',')).join(' ');
  const data = { ...project, values: { ...project.values, orderNumber: 'GOLDEN' } };
  const form = typeof UI !== 'undefined';
  if (form) UI.applyProjectData(data);
  const p = form ? UI.readParams() : Project.params(Project.load(data));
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

// Two lines of a program that say the same: equal commands, every number
// within the last printed digit. Chrome and Node (and browser versions)
// differ in the last bits of sin and atan2, and an arc's centre, found from
// a tangency, carries that up to a ten-thousandth of a mm: enough to round
// the other way now and then. Everything else must be equal.
const DIGIT = 0.00101;
function sameLine(a, b){
  if (a === b) return true;
  if (a === undefined || b === undefined) return false;
  const x = a.match(/[A-Z]-?[\d.]+/g) || [], y = b.match(/[A-Z]-?[\d.]+/g) || [];
  return x.length > 0 && x.length === y.length && x.every((w, i) => w[0] === y[i][0]
    && (w === y[i] || (/[XYZIJ]/.test(w[0]) && Math.abs(w.slice(1) - y[i].slice(1)) <= DIGIT)));
}
function same(file, a, b){
  if (a === b) return true;
  if (a === undefined || b === undefined || !file.endsWith('.tap')) return false;
  const x = a.split('\n'), y = b.split('\n');
  return x.length === y.length && x.every((l, i) => sameLine(l, y[i]));
}

// The first differing lines of two texts, to see at a glance what it is.
function firstDiffs(a, b, max = 3){
  const x = a.split('\n'), y = b.split('\n'), out = [];
  let count = 0;
  for (let i = 0; i < Math.max(x.length, y.length); i++) if (!sameLine(x[i], y[i])) {
    if (++count <= max) out.push(`      ${i + 1}: - ${String(x[i] ?? '').trim().slice(0, 150)}`, `      ${i + 1}: + ${String(y[i] ?? '').trim().slice(0, 150)}`);
  }
  return { count, out };
}

(async () => {
  const list = cases();
  if (!list.length) throw new Error('no cases');
  const node = loadHeadless();
  const page = nodeOnly ? null : await openPage(path.join(ROOT, 'index.html'), { wait: 2000 });
  let failed = 0, missing = 0;
  try {
    for (const { name, data } of list) {
      const dir = path.join(EXPECTED, name);
      const now = node.call(OUTPUT, data);
      if (page) {
        const inPage = await page.evaluate(`(${OUTPUT})(${JSON.stringify(data)})`);
        const other = [...new Set([...Object.keys(now), ...Object.keys(inPage)])].filter(f => !same(f, now[f], inPage[f]));
        if (other.length) {
          failed++;
          console.log(`FAIL ${name}: Node (-) and the page (+) differ`);
          for (const f of other) console.log(`    ${f}\n` + firstDiffs(now[f] || '', inPage[f] || '').out.join('\n'));
          continue;
        }
      }
      if (update) {
        fs.rmSync(dir, { recursive: true, force: true });
        fs.mkdirSync(dir, { recursive: true });
        for (const [f, text] of Object.entries(now)) fs.writeFileSync(path.join(dir, f), text);
        continue;
      }
      const was = readExpected(dir);
      if (!was) { missing++; console.log(`NEW  ${name}: nothing stored yet (--update)`); continue; }
      const bad = [...new Set([...Object.keys(was), ...Object.keys(now)])].filter(f => !same(f, was[f], now[f]));
      if (!bad.length) { if (!orders) console.log(`ok   ${name}`); continue; }
      failed++;
      console.log(`FAIL ${name}`);
      for (const f of bad) {
        if (was[f] === undefined || now[f] === undefined) { console.log(`    ${f}: ${was[f] === undefined ? 'new file' : 'gone'}`); continue; }
        const d = firstDiffs(was[f], now[f]);
        console.log(`    ${f}: ${d.count} line(s) differ`, '\n' + d.out.join('\n'));
      }
    }
    if (page && page.errors.length) { failed++; console.log('page errors:\n  ' + page.errors.join('\n  ')); }
  } finally {
    if (page) await page.close();
  }
  console.log(update ? `${list.length} case(s) stored` : `\n${list.length} case(s), ${failed} failed${missing ? `, ${missing} not stored` : ''}`);
  process.exit(failed || missing ? 1 : 0);
})().catch(e => { console.error(e.message); process.exit(1); });
