#!/usr/bin/env node
// ============================================================================
// check-project — takes projects through the app's own code (in Node; the
// real page in headless Chrome/Edge only for --png) and prints what the layout checks (js/core/validate.js)
// find: the same list as the "⚠ N" badge in the editor. Accepts the
// editor's own project files, deskos.ru configurator exports and saved ERP
// order cards, exactly like "Загрузить".
//
//   node tools/check-project.js <file|folder>...   folders: every DSK*.json inside, recursively
//   node tools/check-project.js --orders           every project in ../дубовые столешницы JDK
//
//   --describe      also list every element: position, size, distances to the edges
//   --gcode         also build the G-code and include its warnings (slower)
//   --png <dir>     save a picture of each preview, problems circled in red
//   --json          machine-readable output (one object per file)
//   --quiet         print only files with problems
//   --table <n>     ERP card with several tables: which one (1 by default)
//
// Exit code 1 if any file has an error-level problem or doesn't load.
// ============================================================================
const fs = require('fs');
const path = require('path');
const { openPage } = require('./lib/browser');
const { ROOT, loadHeadless } = require('./lib/load-app');

const ORDERS_DIR = path.resolve(ROOT, '..', 'дубовые столешницы JDK');

const args = process.argv.slice(2);
const flags = { describe: false, gcode: false, json: false, quiet: false, png: null, table: 1, orders: false };
const inputs = [];
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--png') flags.png = args[++i];
  else if (a === '--table') flags.table = parseInt(args[++i], 10) || 1;
  else if (a.startsWith('--') && a.slice(2) in flags) flags[a.slice(2)] = true;
  else if (a === '-h' || a === '--help') { inputs.length = 0; break; }
  else inputs.push(a);
}
if (flags.orders) inputs.push(ORDERS_DIR);
if (!inputs.length) {
  console.error(fs.readFileSync(__filename, 'utf8').split('\n').filter(l => l.startsWith('//')).slice(1, 22).map(l => l.slice(3)).join('\n'));
  process.exit(2);
}

function collect(p, out){
  const st = fs.statSync(p);
  if (st.isFile()) { out.push(p); return; }
  for (const name of fs.readdirSync(p).sort()) {
    const full = path.join(p, name);
    const s = fs.statSync(full);
    if (s.isDirectory()) collect(full, out);
    else if (/^DSK.*\.json$/i.test(name)) out.push(full);
  }
}
const files = [];
for (const p of inputs) collect(path.resolve(p), files);

// Runs in the app: load one file the way "Загрузить" does, check it.
const CHECK = (text, opts) => {
  const parsed = ConfiguratorImport.parseText(text, { pickTable: () => opts.table - 1 });
  if (!parsed) throw new Error('пустой выбор стола');
  if (typeof UI !== 'undefined') UI.applyProjectData(parsed.data); // the picture
  const project = Project.load(parsed.data), p = Project.params(project);
  const changes = parsed.data.drawn && { at: parsed.data.drawn.at, list: DrawingStamp.compare(parsed.data.drawn, DrawingStamp.of(Drawing.build(p, true))) };
  const issues = Validate.run(p, { frameArticle: project.values.frameArticle, changes, gcode: opts.gcode });
  return {
    order: project.values.orderNumber,
    importWarnings: parsed.warnings || [],
    issues,
    describe: opts.describe ? Validate.describe(p) : null,
    H: p.H,
  };
};

// Circles every problem's spot on the preview, for the picture.
const PAGE_MARK = (issues, H) => {
  const svg = document.getElementById('stage');
  const r = Math.max(15, svg.viewBox.baseVal.width / 60);
  svg.insertAdjacentHTML('beforeend', issues.filter(i => i.at).map(i =>
    `<circle cx="${i.at.x}" cy="${H - i.at.y}" r="${r}" style="fill:none;stroke:#ff2d2d;stroke-width:3px" vector-effect="non-scaling-stroke"/>`).join(''));
  const b = document.getElementById('preview').getBoundingClientRect();
  return { x: b.left, y: b.top, width: b.width, height: b.height };
};

(async () => {
  const page = flags.png ? await openPage(path.join(ROOT, 'index.html'), { wait: 2500 }) : null;
  const app = page ? null : loadHeadless();
  let failed = 0;
  const results = [];
  try {
    if (page) await page.send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
    if (flags.png) fs.mkdirSync(flags.png, { recursive: true });
    for (const file of files) {
      const rel = path.relative(process.cwd(), file);
      let res;
      try {
        const text = fs.readFileSync(file, 'utf8');
        res = page ? await page.evaluate(`(${CHECK})(${JSON.stringify(text)}, ${JSON.stringify(flags)})`) : app.call(CHECK, text, flags);
      } catch (err) {
        failed++;
        results.push({ file: rel, error: err.message });
        if (!flags.json) console.log(`${rel}\n  НЕ ЗАГРУЗИЛСЯ: ${err.message.split('\n')[0]}`);
        continue;
      }
      const errors = res.issues.filter(i => i.level === 'error').length;
      if (errors) failed++;
      if (flags.png) {
        const clip = await page.evaluate(`(${PAGE_MARK})(${JSON.stringify(res.issues)}, ${res.H})`);
        const shot = await page.send('Page.captureScreenshot', { format: 'png', clip: { ...clip, scale: 1 } });
        const out = path.join(flags.png, path.basename(file).replace(/\.json$/i, '') + '.png');
        fs.writeFileSync(out, Buffer.from(shot.result.data, 'base64'));
        res.png = out;
      }
      results.push({ file: rel, ...res });
      if (flags.json) continue;
      if (flags.quiet && !res.issues.length) continue;
      console.log(`${rel}${res.order ? ` (${res.order})` : ''}: ${res.issues.length ? `${res.issues.length} проблем(ы)` : 'ок'}`);
      for (const w of res.importWarnings) console.log(`  импорт: ${w}`);
      for (const i of res.issues) {
        const at = i.at ? ` @ ${i.at.x},${i.at.y}` : '';
        console.log(`  ${i.level === 'error' ? 'ОШИБКА' : 'внимание'} [${i.code}] ${i.message}${at}`);
      }
      if (res.describe) for (const line of res.describe) console.log('    ' + line);
      if (res.png) console.log(`  картинка: ${res.png}`);
    }
    if (page && page.errors.length) {
      failed++;
      if (!flags.json) console.log('Ошибки страницы:\n  ' + page.errors.join('\n  '));
    }
  } finally {
    if (page) await page.close();
  }
  if (flags.json) console.log(JSON.stringify(results, null, 1));
  else if (files.length > 1) {
    const withIssues = results.filter(r => r.error || (r.issues && r.issues.length)).length;
    console.log(`\nФайлов: ${files.length}, с проблемами: ${withIssues}`);
  }
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e.message); process.exit(1); });
