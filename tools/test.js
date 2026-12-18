#!/usr/bin/env node
// ============================================================================
// test — every automatic check in one command, the quick ones first:
//   node tools/test.js
// Exit code 1 if any of them fails; the output of a failed one is printed.
// ============================================================================
const path = require('path');
const { spawnSync } = require('child_process');

const CHECKS = [
  ['register-elements.js', '--check'],
  ['check-elements.js'],
  ['golden.js'],
  ['app-smoke.js'],
  ['editor-smoke.js'],
];

let failed = 0;
for (const [script, ...args] of CHECKS) {
  const t = Date.now();
  const r = spawnSync(process.execPath, [path.join(__dirname, script), ...args], { encoding: 'utf8' });
  const ok = r.status === 0;
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${script} (${((Date.now() - t) / 1000).toFixed(1)} s)`);
  if (!ok) console.log((r.stdout + r.stderr).split('\n').filter(l => !/^ok /.test(l)).map(l => '     ' + l).join('\n'));
}
console.log(failed ? `\n${failed} check(s) failed` : '\nall ok');
process.exit(failed ? 1 : 0);
