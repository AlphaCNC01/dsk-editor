#!/usr/bin/env node
// ============================================================================
// check-elements — validates every element variant's geometry and can
// snapshot/compare it, so a change to how geometry is written down (not to
// the geometry itself) can be proven to change nothing.
//
//   node tools/check-elements.js                     validate only
//   node tools/check-elements.js --snapshot f.json   validate + write snapshot
//   node tools/check-elements.js --compare f.json    validate + compare
//     [--bulge-eps 1e-4]  looser tolerance for bulges only
//
// Compared per element/variant: the expanded `parts` (contour + layer).
// Two contours are equal if they describe the same closed loop: any start
// vertex and either direction (a reversed loop has negated bulges).
// Part order is not compared (exports and G-code order parts themselves).
// Exit code 1 on any error or difference.
// ============================================================================
const fs = require('fs');
const { loadApp } = require('./lib/load-app');

const EPS = 1e-6;
const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };

const { get } = loadApp();
const Elements = get('Elements');
const Layers = get('Layers');

function collect(){
  const out = {};
  for (const el of Elements.all()) {
    if (!el.VARIANTS) continue;
    for (const [key, variant] of Object.entries(el.VARIANTS)) {
      const parts = variant.parts || [];
      out[`${el.id}/${key}`] = parts.map(p => ({
        layer: p.layer,
        verts: p.verts.map(v => ({ x: v.x, y: v.y, bulge: v.bulge || 0 })),
      }));
    }
  }
  return out;
}

// World-space output of every element that has variants, for one fixed
// sample layout: each variant placed once (embeddables: centre anchor, no
// rotation; underframe: every type with fixed insets). Catches changes in
// an element's own build logic, not just in its variant data.
function collectWorld(){
  const out = {};
  const base = { W: 2000, H: 1000 };
  for (const el of Elements.all()) {
    if (!el.VARIANTS) continue;
    for (const key of Object.keys(el.VARIANTS)) {
      const p = el.paramsKey
        ? { ...base, [el.paramsKey]: [{ type: key, anchor: 'center', insetX: 0, insetY: 0 }] }
        : { ...base, underframeType: key, underframeInsetH: 50, underframeInsetV: 10 };
      out[`world:${el.id}/${key}`] = el.buildContours(p).map(e => ({
        layer: e.layer,
        verts: e.contour.map(v => ({ x: v.x, y: v.y, bulge: v.bulge || 0 })),
      }));
    }
  }
  return out;
}

function validate(all){
  const errors = [];
  for (const [id, parts] of Object.entries(all)) {
    if (parts.length === 0) errors.push(`${id}: no geometry`);
    parts.forEach((p, i) => {
      const where = `${id} part ${i + 1} (${p.layer})`;
      if (!Layers.get(p.layer)) errors.push(`${where}: unknown layer`);
      if (p.verts.length < 2) errors.push(`${where}: fewer than 2 vertices`);
      p.verts.forEach((v, vi) => {
        if (![v.x, v.y, v.bulge].every(Number.isFinite)) errors.push(`${where}, vertex ${vi + 1}: not a number`);
      });
      if (p.verts.length === 2 && p.verts.every(v => Math.abs(v.bulge) < EPS)) {
        errors.push(`${where}: 2 straight vertices (degenerate)`);
      }
    });
  }
  return errors;
}

const near = (a, b) => Math.abs(a - b) < EPS;
// --bulge-eps: tolerance for bulges only, to accept rounded literals like
// 0.4142 being replaced by the exact tan(pi/8) of a 90 degree arc.
const BULGE_EPS = parseFloat(opt('--bulge-eps')) || EPS;
const sameVert = (a, b) => near(a.x, b.x) && near(a.y, b.y) && Math.abs(a.bulge - b.bulge) < BULGE_EPS;

// The loop as (point, bulge of the segment leaving it). Reversing it walks
// the points backwards and each segment's bulge moves to its other end,
// negated.
function reversed(verts){
  const n = verts.length;
  return verts.map((_, i) => {
    const v = verts[(n - i) % n];
    const prev = verts[(2 * n - i - 1) % n];
    return { x: v.x, y: v.y, bulge: -prev.bulge };
  });
}

function sameLoop(a, b){
  if (a.length !== b.length) return false;
  const n = a.length;
  for (const cand of [b, reversed(b)]) {
    for (let s = 0; s < n; s++) {
      let ok = true;
      for (let i = 0; i < n && ok; i++) ok = sameVert(a[i], cand[(i + s) % n]);
      if (ok) return true;
    }
  }
  return false;
}

function compare(before, after){
  const diffs = [];
  for (const id of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const a = before[id], b = after[id];
    if (!a) { diffs.push(`${id}: new variant`); continue; }
    if (!b) { diffs.push(`${id}: variant disappeared`); continue; }
    const left = b.slice();
    for (const p of a) {
      const j = left.findIndex(q => q.layer === p.layer && sameLoop(p.verts, q.verts));
      if (j < 0) diffs.push(`${id}: missing ${p.layer} contour starting at (${p.verts[0].x}, ${p.verts[0].y})`);
      else left.splice(j, 1);
    }
    for (const q of left) diffs.push(`${id}: extra ${q.layer} contour starting at (${q.verts[0].x}, ${q.verts[0].y})`);
  }
  return diffs;
}

const local = collect();
const errors = validate(local);
// Instance parameters: declarations, and the geometry at a changed value
// (every parameter at default + 10) still validates.
const Shapes = get('Shapes');
for (const def of Elements.allDefs()) {
  for (const m of Shapes.checkParams(def.params, def.variants)) errors.push(`${def.id}: ${m}`);
  if (!Array.isArray(def.params) || !def.params.length) continue;
  const values = Object.fromEntries(def.params.map(p => [p.key, p.default + 10]));
  const moved = {};
  for (const [key, v] of Object.entries(def.variants)) {
    moved[`${def.id}/${key} (params +10)`] = Shapes.toParts(Shapes.applyParams(v.shapes, def.params, values));
  }
  errors.push(...validate(moved));
}
const current = { ...local, ...collectWorld() };
errors.forEach(e => console.error('ERROR ' + e));
console.log(`${Object.keys(local).length} variants checked, ${errors.length} errors`);

const snap = opt('--snapshot');
if (snap) {
  fs.writeFileSync(snap, JSON.stringify(current, null, 1));
  console.log(`snapshot written: ${snap}`);
}
let diffs = [];
const cmp = opt('--compare');
if (cmp) {
  diffs = compare(JSON.parse(fs.readFileSync(cmp, 'utf8')), current);
  diffs.forEach(d => console.error('DIFF ' + d));
  console.log(`compared with ${cmp}: ${diffs.length} differences`);
}
process.exit(errors.length || diffs.length ? 1 : 0);
