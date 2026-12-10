#!/usr/bin/env node
// ============================================================================
// editor-smoke — drives the geometry editor (geometry-editor/index.html) in
// headless Chrome/Edge with real mouse and keyboard events and checks the
// results: snapping drags, handles, drawing tools, vertex editing, undo,
// operations, the code and sheet tabs, and saving (against an in-memory copy
// of the project files: nothing on disk is touched). Run after changing the
// editor or js/core/*:
//   node tools/editor-smoke.js        prints each check, exit 1 on a failure
// ============================================================================
const fs = require('fs');
const path = require('path');
const { openPage, sleep } = require('./lib/browser');
const { ROOT } = require('./lib/load-app');

const EDITOR = path.join(ROOT, 'geometry-editor', 'index.html');
let failed = 0;
function check(name, ok, detail){
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${!ok && detail !== undefined ? '  — ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : ''}`);
}
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

async function open(){
  const p = await openPage(EDITOR, { wait: 2000 });
  await p.send('Emulation.setDeviceMetricsOverride', { width: 1500, height: 900, deviceScaleFactor: 1, mobile: false });
  await sleep(300);
  const ev = (e) => p.evaluate(e);
  const json = async (e) => JSON.parse(await ev(`JSON.stringify(${e})`));
  // world point -> page pixel
  const at = async (x, y) => json(`(() => { const r = document.getElementById('canvas').getBoundingClientRect(); const q = Viewport.toScreen({x:${x},y:${y}}); return {x: r.left+q.x, y: r.top+q.y}; })()`);
  const mouse = (type, pt, extra = {}) => p.send('Input.dispatchMouseEvent', { type, x: pt.x, y: pt.y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, ...extra });
  const drag = async (a, b) => {
    await mouse('mouseMoved', a, { buttons: 0 }); await mouse('mousePressed', a);
    for (let k = 1; k <= 6; k++) await mouse('mouseMoved', { x: a.x + (b.x - a.x) * k / 6, y: a.y + (b.y - a.y) * k / 6 });
    await mouse('mouseReleased', b);
  };
  const click = async (a) => { await mouse('mouseMoved', a, { buttons: 0 }); await mouse('mousePressed', a); await mouse('mouseReleased', a); };
  const VK = { Delete: 46, Escape: 27, Enter: 13, Backspace: 8 };
  const key = async (k, code, mods = 0) => {
    await p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, modifiers: mods, windowsVirtualKeyCode: VK[k] || k.toUpperCase().charCodeAt(0) });
    await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, modifiers: mods });
  };
  const shapes = () => json('Doc.shapes()');
  return { p, ev, json, at, drag, click, key, shapes };
}

// ---------- canvas, tools, operations, tabs ----------
async function interaction(){
  const { p, ev, json, at, drag, click, key, shapes } = await open();
  try {
    await ev(`Doc.open('pult','standard'); 1`);
    await sleep(300); // opening fits the view on the next frame: fit after it
    await ev(`Viewport.fit({minX:-100,minY:-60,maxX:100,maxY:60}); 1`);
    // every point used below must be on screen
    const box = await json(`(() => { const r = document.getElementById('canvas').getBoundingClientRect(); return {l: r.left, t: r.top, r: r.right, b: r.bottom}; })()`);
    for (const [x, y] of [[-60, 35], [60, -45], [-60, -45]]) {
      const q = await at(x, y);
      if (q.x < box.l || q.x > box.r || q.y < box.t || q.y > box.b) throw new Error('test points off the canvas: the layout changed');
    }
    const orig = await shapes();

    // drag a hole: the grabbed hole snaps onto the 1 mm grid
    await drag(await at(-45.8, 25.2), await at(-40.3, 30.2));
    let s = await shapes();
    check('drag moves the hole', s[2].x > -42 && s[2].x < -39 && s[2].y > 29 && s[2].y < 31, s[2]);
    check('drag lands on the grid', Number.isInteger(s[2].x) && Number.isInteger(s[2].y), s[2]);
    await key('z', 'KeyZ', 2);
    s = await shapes();
    check('Ctrl+Z undoes the drag', s[2].x === orig[2].x && s[2].y === orig[2].y, s[2]);
    await key('y', 'KeyY', 2);
    check('Ctrl+Y redoes it', (await shapes())[2].x !== orig[2].x);
    await key('z', 'KeyZ', 2);

    // resize a rect by its right edge handle
    await click(await at(0, 30));
    check('click selects the rect under it', JSON.stringify(await json('Doc.getSelection()')) === '[0]', await json('Doc.getSelection()'));
    await drag(await at(55, 20), await at(60.2, 21));
    s = await shapes();
    check('edge handle resizes one side', near(s[0].w, 115) && near(s[0].x, 2.5) && near(s[0].h, 40), s[0]);

    // drawing tools
    await key('r', 'KeyR');
    await drag(await at(-20, -30), await at(20.1, -40.1));
    s = await shapes();
    const r = s[s.length - 1];
    check('rect tool draws a snapped rect', r.type === 'rect' && near(r.x, 0) && near(r.y, -35) && near(r.w, 40) && near(r.h, 10) && r.layer === 'PHYSICAL', r);
    await key('h', 'KeyH');
    await click(await at(0.2, -0.3));
    s = await shapes();
    check('hole tool places a hole', s[s.length - 1].type === 'hole' && s[s.length - 1].x === 0 && s[s.length - 1].y === 0, s[s.length - 1]);
    await key('p', 'KeyP');
    for (const [x, y] of [[-50, -45], [-30, -45], [-40, -30]]) await click(await at(x, y));
    await key('Enter', 'Enter');
    s = await shapes();
    const pathIdx = s.length - 1;
    check('path tool closes a 3-vertex path', s[pathIdx].type === 'path' && s[pathIdx].verts.length === 3, s[pathIdx]);
    await key('Escape', 'Escape');
    check('Esc returns to the select tool', await ev('Tools.current()') === 'select');

    // vertex editing on the new path (selected after drawing)
    await drag(await at(-30, -45), await at(-25, -40));
    s = await shapes();
    check('vertex drag moves one vertex', s[pathIdx].verts.some(v => v.x === -25 && v.y === -40) && s[pathIdx].verts.length === 3, s[pathIdx].verts);
    const e0 = s[pathIdx].verts;
    const mid = e0.map((v, i) => { const q = e0[(i + 1) % e0.length]; return { x: (v.x + q.x) / 2, y: (v.y + q.y) / 2 }; });
    await drag(await at(mid[0].x, mid[0].y), await at(mid[0].x, mid[0].y - 6));
    check('midpoint handle inserts a vertex', (await shapes())[pathIdx].verts.length === 4, (await shapes())[pathIdx].verts);
    const fil = await json(`(() => { Doc.select([${pathIdx}], {vertex: 0}); Ops.filletVertex(2); return Doc.shapes()[${pathIdx}].verts; })()`);
    check('fillet adds an arc', fil.length === 5 && fil.some(v => Math.abs(v.bulge) > 0.01), fil);
    await key('Escape', 'Escape'); await key('Escape', 'Escape');

    // frame selection, left to right = shapes fully inside
    await drag(await at(-60, 35), await at(60, 14));
    check('frame selects the shapes inside', JSON.stringify(await json('Doc.getSelection()')) === '[2,3]', await json('Doc.getSelection()'));

    // operations
    const ops = await json(`(() => {
      const n0 = Doc.shapes().length;
      Doc.select([2]); Ops.mirror('x', {pivot:'origin', copy:true});
      const copy = (x) => JSON.parse(JSON.stringify(x)); // later operations edit shapes in place
      const m = copy(Doc.shapes()[Doc.shapes().length - 1]);
      Doc.select([1]); Ops.rotate(90, {}); const r90 = copy(Doc.shapes()[1]);
      const a = Doc.shapes().length; Doc.select([3]); Ops.array(3, 10, 2, 5); const b = Doc.shapes().length;
      Doc.select([0]); Ops.toPath(); const tp = Doc.shapes()[0];
      Ops.setOrigin('bl'); const bb = ShapeOps.boundsOf(Doc.shapes());
      return { n0, m, r90, added: b - a, tp: tp.type, bb };
    })()`);
    check('mirror copy about the origin', ops.m.type === 'hole' && near(ops.m.x, 46) && near(ops.m.y, 25), ops.m);
    check('rotate 90 swaps a rect\'s sides', near(ops.r90.w, 20) && near(ops.r90.h, 120) && !ops.r90.angle, ops.r90);
    check('array 3x2 adds 5 copies', ops.added === 5, ops.added);
    check('to path converts a rect', ops.tp === 'path');
    check('origin to bottom-left', near(ops.bb.minX, 0) && near(ops.bb.minY, 0), ops.bb);

    // code tab: edits flow into the model, broken code shows an error
    await ev(`Doc.open('pult','standard'); document.querySelector('[data-tab=code]').click(); 1`);
    await sleep(200);
    await ev(`(() => { const cm = document.querySelector('.CodeMirror').CodeMirror; const t = cm.getValue().split("label: 'Пульт ST'").join("label: 'Пульт ST X'"); cm.replaceRange(t, {line:0,ch:0}, {line: cm.lineCount(), ch: 0}, '+input'); return 1; })()`);
    await sleep(700);
    check('code tab edit reaches the model', await ev('Doc.variant().label') === 'Пульт ST X');
    await ev(`(() => { const cm = document.querySelector('.CodeMirror').CodeMirror; cm.replaceRange('oops(', {line:5,ch:0}, {line:5,ch:0}, '+input'); return 1; })()`);
    await sleep(700);
    check('broken code shows an error', (await ev(`document.getElementById('codeError').textContent`)).length > 0);

    // sheet tab (on a variant the steps above didn't touch)
    await ev(`Doc.open('pult','sensor'); document.querySelector('[data-tab=sheet]').click(); 1`);
    await sleep(300);
    check('sheet tab renders', await ev(`!!document.querySelector('#sheetView svg') && document.getElementById('sheetInfo').textContent`) === 'A4 альбомный, 1:1');
    await ev(`Doc.change(v => { v.shapes[0].x = -40; }); 1`);
    check('sheet follows edits', await ev(`[...document.querySelectorAll('#sheetView text')].some(t => t.textContent === '-40')`));
    const dxf = await ev(`(() => { const b = ElementSheet.toDXF(ElementSheet.build(Doc.variant(), {})); return new TextDecoder('windows-1251').decode(b); })()`);
    check('sheet DXF is cp1251 with Cyrillic', dxf.includes('ANSI_1251') && dxf.includes('Обработка') && dxf.includes('%%c6'));

    check('no console errors (canvas)', p.errors.length === 0, p.errors);
  } finally { await p.close(); }
}

// ---------- saving, against an in-memory project ----------
async function saving(){
  const files = {};
  for (const f of ['index.html', 'geometry-editor/index.html', 'sw.js']) files[f] = fs.readFileSync(path.join(ROOT, f), 'utf8');
  for (const f of fs.readdirSync(path.join(ROOT, 'js/elements'))) if (f.endsWith('.js')) files['js/elements/' + f] = fs.readFileSync(path.join(ROOT, 'js/elements', f), 'utf8');
  const { p, ev, json } = await open();
  try {
    await ev(`(() => {
      const F = window.__files = ${JSON.stringify(files)};
      Object.defineProperty(ProjectFS, 'connected', { get: () => true });
      Object.defineProperty(ProjectFS, 'name', { get: () => 'mem' });
      ProjectFS.read = async (p) => { if (!(p in F)) throw new Error('no ' + p); return F[p]; };
      ProjectFS.exists = async (p) => p in F;
      ProjectFS.write = async (p, t) => { F[p] = t; };
      ProjectFS.list = async (d) => Object.keys(F).filter(k => k.startsWith(d + '/') && !k.slice(d.length + 1).includes('/')).map(k => k.slice(d.length + 1)).sort();
      window.confirm = (m) => { window.__confirm = m; return false; };
      return 1;
    })()`);
    await ev('Library.fromDisk().then(() => 1)');
    const changed = await json(`Doc.list().filter(e => Library.textOf(e) !== __files[e.file]).map(e => e.id)`);
    check('unchanged elements re-save byte for byte', changed.length === 0, changed);

    await ev(`Doc.open('pult','standard'); Doc.change(v => { v.shapes[2].x = -47; }); 1`);
    const msg = await ev(`Library.save(Doc.current()).then(m => m, e => 'ERR ' + e.message)`);
    const a = files['js/elements/pult.js'].split('\n'), b = (await ev(`__files['js/elements/pult.js']`)).split('\n');
    const diff = a.map((l, i) => l !== b[i] ? i : null).filter(i => i !== null);
    check('moving one hole changes one line', !msg.startsWith('ERR') && diff.length === 1 && b[diff[0]].includes('x: -47'), { msg, diff });
    check('saved element is clean', await ev('Doc.isDirty()') === false);

    await ev(`__files['js/elements/pult.js'] += '// external' + String.fromCharCode(10); Doc.change(v => { v.shapes[2].x = -48; }); 1`);
    const conflict = await ev(`Library.save(Doc.current()).then(m => m, e => 'ERR ' + e.message)`);
    check('external change asks before overwriting', !!(await ev('window.__confirm || ""')) && (await ev(`__files['js/elements/pult.js']`)).includes('// external'), conflict);

    await ev(`Library.create({ id: 'smokeWidget', paramsKey: 'smokeWidgets', sku: 'SW', label: 'Тест' }); Doc.open('smokeWidget'); Doc.change(v => { v.shapes.push({ type: 'rect', x: 0, y: 0, w: 50, h: 20, layer: 'PHYSICAL' }, { type: 'hole', x: 10, y: 0, kind: 'A' }); }); 1`);
    const created = await ev(`Library.save(Doc.current()).then(m => m, e => 'ERR ' + e.message)`);
    const out = await json('__files');
    check('new element is written', !created.startsWith('ERR') && /defineElement\(\{/.test(out['js/elements/smoke-widget.js'] || ''), created);
    for (const f of ['index.html', 'geometry-editor/index.html', 'sw.js']) {
      check(`new element registered in ${f}`, out[f].includes('smoke-widget.js') && out[f].includes('\r\n') === files[f].includes('\r\n'));
    }
    const bad = await ev(`(Doc.change(v => { v.shapes.push({ type: 'rect', x: 0, y: 0, w: 0, h: 20, layer: 'NOPE' }); }), Library.save(Doc.current()).then(m => m, e => 'ERR ' + e.message))`);
    check('invalid shapes block saving', bad.startsWith('ERR'), bad);

    check('no console errors (saving)', p.errors.length === 0, p.errors);
  } finally { await p.close(); }
}

(async () => {
  await interaction();
  await saving();
  console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
