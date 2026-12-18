#!/usr/bin/env node
// ============================================================================
// app-smoke — drives the main editor (index.html) in headless Chrome/Edge
// with real mouse and keyboard events and checks what can't be seen from
// the geometry alone:
//   - the layout checks (js/core/validate.js) find what they should, on
//     layouts broken on purpose, and stay silent on a clean one; the badge
//     shows their number;
//   - a click on an element goes to its settings (its row flashes, the
//     cursor goes into its field), nothing is drawn over the preview, a
//     click on the empty tabletop goes to its size, off the tabletop to
//     the order number;
//   - Ctrl+Z / Ctrl+Y (by key position: the Russian layout too) undo and
//     redo field edits, list additions and removals; loading a project
//     starts a new history.
//   node tools/app-smoke.js        prints each check, exit 1 on a failure
// ============================================================================
const path = require('path');
const { openPage, sleep } = require('./lib/browser');
const { ROOT } = require('./lib/load-app');

let failed = 0;
function check(name, ok, detail){
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${!ok && detail !== undefined ? '  — ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : ''}`);
}

// A clean project to start every case from.
const BASE = {
  fileType: 'tabletop-layout-project', version: 2,
  values: {
    orderNumber: 'DSK-TEST', rectW: '1600', rectH: '800', rectThickness: '30', rTop: '5', rBottom: '50', rNotch: '50',
    tabletopShape: 'rect', underframeType: 'Rival-Home', underframeInsetH: '50', underframeInsetV: '0', dimensionsOn: true,
  },
  instances: {},
};
const project = (values = {}, instances = {}) => ({ ...BASE, values: { ...BASE.values, ...values }, instances });

(async () => {
  const page = await openPage(path.join(ROOT, 'index.html'), { wait: 2500 });
  const ev = (e) => page.evaluate(e);
  const json = async (e) => JSON.parse(await ev(`JSON.stringify(${e})`));
  const load = (data) => ev(`UI.applyProjectData(${JSON.stringify(data)}), 1`);
  const codes = async (data, opts = '{}') => { await load(data); return json(`UI.validate(${opts}).map(i => i.code)`); };
  const mouse = (type, pt, extra = {}) => page.send('Input.dispatchMouseEvent', { type, x: pt.x, y: pt.y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, ...extra });
  const click = async (pt) => { await mouse('mouseMoved', pt, { buttons: 0 }); await mouse('mousePressed', pt); await mouse('mouseReleased', pt); await sleep(100); };
  // drawing mm (Y up) -> page pixel
  const at = (x, y) => json(`(() => { const s = document.getElementById('stage'); const H = UI.readParams().H;
    const q = new DOMPoint(${x}, H - ${y}).matrixTransform(s.getScreenCTM()); return { x: q.x, y: q.y }; })()`);
  const key = async (code, mods = 0, keyName) => {
    const k = keyName || code.replace(/^Key/, '').toLowerCase();
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, modifiers: mods, windowsVirtualKeyCode: code.startsWith('Key') ? code.charCodeAt(3) : 27 });
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, modifiers: mods });
    await sleep(100);
  };
  const CTRL = 2, SHIFT = 8;

  try {
    await page.send('Emulation.setDeviceMetricsOverride', { width: 1500, height: 900, deviceScaleFactor: 1, mobile: false });
    await sleep(300);

    // ---------- checks ----------
    check('clean project: no problems', (await codes(project({}, {
      chargers: [{ anchor: 'topRight', insetX: 300, insetY: 200 }],
    }))).length === 0, await json('UI.validate()'));

    let c = await codes(project({}, { chargers: [{ anchor: 'topRight', insetX: -200, insetY: 200 }] }));
    check('element off the tabletop: outside', c.includes('outside'), c);

    c = await codes(project({}, { chargers: [{ anchor: 'center', insetX: 0, insetY: 0 }, { anchor: 'center', insetX: 20, insetY: 0 }] }));
    check('two chargers in one place: overlap', c.includes('overlap'), c);

    c = await codes(project({}, {
      chargers: [{ anchor: 'center', insetX: 0, insetY: 0 }],
      phoneStands: [{ anchor: 'center', insetX: 0, insetY: 0 }],
    }));
    check('phone slot over a charger pocket: wall', c.includes('wall'), c);

    c = await codes(project({ rectW: '2000', underframeType: 'MoveDesk-MAX' }));
    check('frame wider than its range: frameWidth', c.includes('frameWidth'), c);

    c = await codes(project({ frameArticle: 'DM70-BK' }));
    check('frame article of another underframe: frameArticle', c.includes('frameArticle'), c);

    c = await codes(project({ tabletopShape: 'corner', cornerSide: 'right', cornerW: '1700', cornerD: '300' }));
    check('corner cut wider than the tabletop: cornerCut', c.includes('cornerCut'), c);

    const trap = (v = {}, inst = {}) => project({ tabletopShape: 'trapezoid', trapW: '420', trapD: '140', trapR: '50', trapNotchOn: true, underframeType: 'none', ...v }, inst);
    c = await codes(trap());
    check('trapezoid: no problems', c.length === 0, c);
    const saved = await json('UI.buildProjectData().values');
    check('trapezoid: saved with the project', saved.tabletopShape === 'trapezoid' && saved.trapW === '420' && saved.trapD === '140' && saved.trapNotchOn === true, saved);
    check('trapezoid: ergo notch can be turned off', await (async () => {
      const on = await ev('UI.readParams().notchOn');
      await load(trap({ trapNotchOn: false }));
      return on === true && await ev('UI.readParams().notchOn') === false;
    })());
    c = await codes(trap({ trapW: '800' }));
    check('trapezoid cuts wider than the tabletop: trapCut', c.includes('trapCut'), c);
    c = await codes(trap({}, { topNotches: [{ type: 'rect', width: 300, offset: 300, r: 5 }] }));
    check('wire cutout over a slanted cut: notchOnSlant', c.includes('notchOnSlant'), c);
    c = await codes(trap({}, { outletBlocks: [{ anchor: 'topLeft', insetX: 300, insetY: 115 }] }));
    check('outlet block over a slanted cut: outside', c.includes('outside'), c);
    c = await codes(trap({ underframeType: 'Rival-Home', rectH: '600', trapD: '300', underframeInsetH: '0' }));
    check('frame screws under a slanted cut: frameOffTop', c.includes('frameOffTop'), c);

    // Ergo notch shifted sideways: the cutout and a pull-out under it move.
    const notch = () => json(`(() => { const p = UI.readParams(), t = Elements.all().find(e => e.id === 'tabletopOutline');
      const c = t.cutoutRegions(p).find(r => r.source.key === 'shape').contour, xs = c.map(v => v[0] !== undefined ? v[0] : v.x);
      const pl = Elements.resolveInset('bottom', p.pullouts[0].insetX, p.pullouts[0].insetY, { minX: 0, minY: 0, maxX: p.W, maxY: p.H });
      return [Math.min(...xs), Math.max(...xs), pl.x].map(Math.round); })()`);
    const ergo = { tabletopShape: 'ergo', notchBottom: '680', notchTop: '570', notchH: '50' };
    c = await codes(project({ ...ergo, notchShift: '-200' }, { pullouts: [{ type: 'drawer610', anchor: 'bottom' }] }));
    let n = await notch();
    check('ergo notch shifted left: cutout and pull-out move', JSON.stringify(n) === '[260,940,600]' && !c.length, { n, c });
    check('ergo notch shift: saved with the project', (await json('UI.buildProjectData().values')).notchShift === '-200');
    c = await codes(project({ ...ergo, notchShift: '500' }));
    check('ergo notch shifted past the edge: notchShift', c.includes('notchShift'), c);
    await load(project(ergo, { pullouts: [{ type: 'drawer610', anchor: 'bottom' }] }));
    n = await notch();
    check('a project without the notch shift loads centred', JSON.stringify(n) === '[460,1140,800]', n);

    // Shifted or several cutouts: one chain per edge — widths, gaps, edges.
    const dimTexts = () => json('Dimensions.build(UI.readParams()).texts.map(t => t.text)');
    await load(project({ ...ergo, notchShift: '150' }, { topNotches: [{ type: 'tslot', width: 300, offset: -400, r: 5 }, { type: 'rect', width: 200, offset: 250, r: 5 }] }));
    let d = await dimTexts();
    const has = (...ls) => ls.every(l => d.includes(l + ' мм'));
    check('shifted ergo notch: chain to both edges', has('610', '680', '310'), d);
    check('two wire cutouts: one chain along the back', has('250', '300', '400', '200', '450'), d);
    await load(project({}, { topNotches: [{ type: 'tslot', width: 300, offset: 0, r: 5 }] }));
    d = await dimTexts();
    check('one centred cutout: just its width', has('300') && !has('650'), d);

    const legs = () => json(`(() => { const p = UI.readParams(), u = Elements.all().find(e => e.id === 'underframe');
      const b = Shapes.partsBounds(u.buildContours(p).map(c => ({ verts: c.contour }))); return [b.minX, p.W - b.maxX, u.checkWidth(p).width, ...p.pults.map(i => i.insetX)].map(Math.round); })()`);
    const pultPair = { pults: [{ type: 'standard', anchor: 'bottomLeft' }, { type: 'standard', anchor: 'bottomRight' }] };
    c = await codes(project({ underframeShift: '30' }, pultPair));
    let l = await legs();
    check('frame shifted right: both legs and the pults move, same width', JSON.stringify(l) === '[80,20,1500,190,130]' && !c.length, { l, c });
    c = await codes(project({ underframeShift: '-70' }));
    check('frame shifted past the edge: frameShift', c.includes('frameShift'), c);
    await load(project({}, pultPair));
    l = await legs();
    check('a project without the shift loads centred', JSON.stringify(l) === '[50,50,1500,160,160]', l);

    // A channel the router can't lay: stand the router down for a moment.
    c = await codes(project({}, {
      chargers: [{ anchor: 'center', insetX: 0, insetY: 0, cableTarget: 'smallPocket:0' }],
      cablePockets: [{ type: 'small', anchor: 'topLeft', insetX: 300, insetY: 100 }],
    }));
    check('routed channel: no channel problem', !c.includes('channel'), c);
    await ev(`window.__route = ChannelRouter.route; ChannelRouter.route = (r) => r.map(() => null); 1`);
    c = await json(`UI.validate().map(i => i.code)`);
    await ev(`ChannelRouter.route = window.__route; 1`);
    check('channel that could not be laid: channel', c.includes('channel'), c);

    // ---------- badge ----------
    await load(project({}, { chargers: [{ anchor: 'center', insetX: 0, insetY: 0 }, { anchor: 'center', insetX: 20, insetY: 0 }] }));
    await sleep(700);
    const badge = await json(`(() => { const b = document.getElementById('issuesBadge'); return { hidden: b.hidden, text: b.textContent }; })()`);
    check('badge shows the number of problems', !badge.hidden && /⚠ \d/.test(badge.text), badge);
    await load(project());
    await sleep(700);
    check('badge hidden when clean', await ev(`document.getElementById('issuesBadge').hidden`));

    // ---------- click to go to the settings ----------
    await load(project({}, {
      chargers: [{ anchor: 'topRight', insetX: 300, insetY: 200 }, { anchor: 'topLeft', insetX: 400, insetY: 200 }],
      topNotches: [{ type: 'tslot', width: 300, offset: 0, r: 5 }],
    }));
    await sleep(300);
    const focused = () => json(`(() => { const a = document.activeElement; return { id: a.id || null, field: a.dataset.field || null, idx: a.dataset.idx || null, list: a.closest('[id$="List"]')?.id || null }; })()`);
    const flashing = () => json(`[...document.querySelectorAll('.flash')].map(n => n.closest('[id$="List"]')?.id || n.dataset.section)`);

    await click(await at(400, 600));
    let f = await focused();
    check('click on a charger: cursor in its X field', f.field === 'insetX' && f.idx === '1' && f.list === 'chargersList', f);
    check('its row flashes', JSON.stringify(await flashing()) === '["chargersList"]', await flashing());
    const hue = await ev(`getComputedStyle(document.querySelectorAll('#chargersList > .instance-row')[1]).getPropertyValue('--hue').trim()`);
    check('in its section\'s hue', hue === '55', hue);
    check('nothing drawn over the preview', await ev(`!document.querySelector('#selectionOverlay')`));
    await sleep(1300);
    check('the flash is gone after a moment', (await flashing()).length === 0, await flashing());

    await click(await at(800, 790));
    f = await focused();
    check('click in a T-slot: its cutout\'s fields', f.list === 'topNotchesList' && f.idx === '0', f);

    // the middle of the left leg's top plate
    const leg = await json(`(() => { const e = Drawing.build(UI.readParams()).find(e => e.source && e.source.key === 'underframe' && e.layer === 'PHYSICAL');
      const xs = e.contour.map(v => v.x), ys = e.contour.map(v => v.y);
      return { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 }; })()`);
    await click(await at(leg.x, leg.y));
    f = await focused();
    check('click on the underframe: its type select', f.id === 'underframeType', f);
    check('its section flashes', JSON.stringify(await flashing()) === '["underframe"]', await flashing());

    await sleep(1300);
    await click(await at(800, 500));
    f = await focused();
    check('click on the empty tabletop: cursor in its width', f.id === 'rectW', f);
    check('the size section flashes', JSON.stringify(await flashing()) === '["tabletop"]', await flashing());

    await sleep(1300);
    await click(await at(800, -60));
    f = await focused();
    check('click off the tabletop: cursor in the order number', f.id === 'orderNumber', f);
    check('the project section flashes', await ev(`document.getElementById('orderHeader').classList.contains('flash')`));

    // ---------- undo / redo ----------
    await load(project());
    await sleep(700);
    await ev(`(() => { const i = document.getElementById('rectW'); i.focus(); i.value = '1750'; i.dispatchEvent(new Event('input', { bubbles: true })); })(), 1`);
    await sleep(800);
    await ev(`document.getElementById('rectW').blur(), 1`);
    await key('KeyZ', CTRL);
    check('Ctrl+Z undoes a field edit', await ev(`document.getElementById('rectW').value`) === '1600', await ev(`document.getElementById('rectW').value`));
    await key('KeyY', CTRL);
    check('Ctrl+Y redoes it', await ev(`document.getElementById('rectW').value`) === '1750', await ev(`document.getElementById('rectW').value`));
    await key('KeyZ', CTRL | SHIFT);
    check('Ctrl+Shift+Z with nothing to redo changes nothing', await ev(`document.getElementById('rectW').value`) === '1750');

    await ev(`document.getElementById('addChargersBtn').click(), 1`);
    await sleep(800);
    check('a charger was added', await ev(`UI.readParams().chargers.length`) === 1);
    await key('KeyZ', CTRL, 'я'); // Russian layout: same key, another letter
    check('Ctrl+Z (Russian layout) undoes the addition', await ev(`UI.readParams().chargers.length`) === 0);
    await key('KeyZ', CTRL);
    check('second Ctrl+Z goes one more step back', await ev(`document.getElementById('rectW').value`) === '1600');

    await ev(`(() => { const i = document.getElementById('orderComment'); i.focus(); })(), 1`);
    await key('KeyZ', CTRL);
    check('Ctrl+Z in a text field is left to the browser', await ev(`document.getElementById('rectW').value`) === '1600');
    await ev(`document.activeElement.blur(), 1`);

    await load(project({ rectW: '1900' }));
    await sleep(700);
    await key('KeyZ', CTRL);
    check('loading a project starts a new history', await ev(`document.getElementById('rectW').value`) === '1900');

    // Channels stay on the pocket they were sent to when another one goes.
    const pocket = (insetX, type = 'small') => ({ type, anchor: 'top', insetX, insetY: 150 });
    const target = () => ev(`UI.buildProjectData().instances.chargers[0].cableTarget`);
    const withTarget = (cableTarget) => load(project({}, { cablePockets: [pocket(-500), pocket(0), pocket(500)],
      chargers: [{ anchor: 'topLeft', insetX: 300, insetY: 400, cableTarget }] }));
    const removePocket = (i) => ev(`document.querySelectorAll('#cablePocketsList .instance-remove-btn')[${i}].click(), 1`);
    await withTarget('smallPocket:1');
    await removePocket(0);
    check('another pocket removed: the channel stays on its own', await target() === 'smallPocket:0', await target());
    await removePocket(0);
    check('its own pocket removed: no channel, not the next pocket', await target() === 'none', await target());
    await withTarget('smallPocket:1');
    await ev(`(() => { const s = document.querySelectorAll('#cablePocketsList select[data-field="type"]')[1];
      s.value = 'big'; s.dispatchEvent(new Event('change')); })(), 1`);
    check('its own pocket became a big one: the channel follows', await target() === 'bigPocket:0', await target());

    // A file remembers its drawing: parts drawn differently now are listed.
    await load(project({}, { chargers: [{ anchor: 'topLeft', insetX: 300, insetY: 400 }], pults: [{ type: 'standard', anchor: 'bottomLeft' }] }));
    const file = await json('JSON.parse(UI.projectJson())');
    await load(file);
    check('a file just saved: nothing changed', (await json('UI.drawingChanges()')) === null, await json('UI.drawingChanges()'));
    const older = structuredClone(file); // the charger was drawn 5 mm further left, the pult had another hole
    older.drawn.items['chargers:0'] = older.drawn.items['chargers:0'].split(';').map(c => c.split(',').map((v, i) => i === 0 || i === 2 ? String(+v - 5) : v).join(',')).join(';');
    older.drawn.items['pults:0'] = older.drawn.items['pults:0'].split(';').slice(1).join(';');
    await load(older);
    await sleep(600);
    const list = await json(`UI.validate().filter(i => i.code === 'changed').map(i => i.message)`);
    check('a part drawn differently than when saved: changed', list.length === 2 && list.some(m => /зарядка №1.*сдвиг на 5 мм по X и 0 мм/.test(m)) && list.some(m => /Пульт №1.*другие контуры/.test(m)), list);
    check('its list opens by itself', await ev(`!document.getElementById('issuesList').hidden`));
    await ev(`document.getElementById('issuesList').hidden = true, 1`);

    // A file without some fields opens the same whatever was open before.
    const fresh = await json('UI.buildProjectData().values');
    await load(project({ tabletopShape: 'trapezoid', trapW: '300', cornerW: '700', cornerSide: 'left', trapNotchOn: false }));
    await load(project());
    const again = await json('UI.buildProjectData().values');
    check('fields a file lacks are not left from the previous project', JSON.stringify(again) === JSON.stringify(fresh),
      Object.keys(fresh).filter(k => fresh[k] !== again[k]));

    // Retired variants (hidden: true): not offered in a row of another type,
    // still listed and selected in a row of an old project that uses them.
    // The tray has one type left to offer, so a HOOK row has no select at all.
    await load(project({}, {
      pults: [{ type: 'standard', anchor: 'bottomLeft' }, { type: 'sensor', anchor: 'bottomRight' }],
      trays: [{ type: 'HOOK', anchor: 'topCenter' }, { type: '60', anchor: 'topCenter' }, { type: '80', anchor: 'topCenter' }],
      // no type: saved before types existed, drawn as the old default 'standard'
      pullouts: [{ type: 'drawer610', anchor: 'bottom' }, { anchor: 'bottom' }],
    }));
    await sleep(300);
    const typeSelects = await json(`[...document.querySelectorAll('select[data-field="type"]')]
      .map(s => ({ value: s.value, options: [...s.options].map(o => o.value) }))`);
    const pultRows = typeSelects.filter(s => s.options.includes('embeddedUsb'));
    const trayRows = typeSelects.filter(s => s.options.includes('HOOK'));
    const pulloutRows = typeSelects.filter(s => s.options.includes('drawer610'));
    check('retired variants are hidden from new choices',
      pultRows.length === 2 && trayRows.length === 2 && pulloutRows.length === 2
      && !pultRows[0].options.includes('sensor') && trayRows.every(r => r.options.length === 2)
      && !pulloutRows[0].options.includes('standard'), typeSelects);
    check('an old project keeps its retired variant',
      pultRows[1] && pultRows[1].value === 'sensor' && trayRows[0] && trayRows[0].value === '60'
      && trayRows[1] && trayRows[1].value === '80' && pulloutRows[1] && pulloutRows[1].value === 'standard', typeSelects);
    await ev(`document.getElementById('addPulloutsBtn').click(), 1`);
    await sleep(200);
    check('a new pull-out starts as the 610 mm drawer',
      await ev(`[...document.querySelectorAll('select[data-field="type"]')].filter(s => [...s.options].some(o => o.value === 'drawer610')).pop().value`) === 'drawer610');

    const unlike = await json(`Project.FIELDS.filter(f => f.options).filter(f => {
      const a = [...document.getElementById(f.id).options].map(o => o.value).sort(), b = [...f.options()].sort();
      return JSON.stringify(a) !== JSON.stringify(b); }).map(f => f.id)`);
    check('every select offers what Project.FIELDS lists', !unlike.length, unlike);

    check('no page errors', !page.errors.length, page.errors);
  } finally {
    await page.close();
  }
  console.log(failed ? `\n${failed} FAILED` : '\nall ok');
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
