#!/usr/bin/env node
// ============================================================================
// register-elements — makes index.html, geometry-editor/index.html and
// sw.js list exactly the data files present in js/elements/*.js (the block
// between the elements:begin / elements:end markers). Run after adding or
// removing an element file. Prints what changed; --check only reports and
// exits 1 if something is out of sync.
// ============================================================================
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const check = process.argv.includes('--check');

const ctx = vm.createContext({});
vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/core/element-file.js'), 'utf8'), ctx);
const ElementFile = vm.runInContext('ElementFile', ctx);

const files = fs.readdirSync(path.join(ROOT, 'js/elements'))
  .filter(f => f.endsWith('.js'))
  .map(f => 'js/elements/' + f);

let outOfSync = 0;
for (const reg of ElementFile.REGISTRATIONS) {
  const full = path.join(ROOT, reg.path);
  const before = fs.readFileSync(full, 'utf8');
  const after = ElementFile.syncList(before, files, reg);
  if (after === before) { console.log(`${reg.path}: up to date`); continue; }
  outOfSync++;
  if (check) { console.log(`${reg.path}: OUT OF SYNC`); continue; }
  fs.writeFileSync(full, after);
  console.log(`${reg.path}: updated`);
}
process.exit(check && outOfSync ? 1 : 0);
