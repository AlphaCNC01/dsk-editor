#!/usr/bin/env node
// ============================================================================
// typecheck — checks the types described in types.d.ts and in the JSDoc of
// js/core, js/elements, js/render and js/export (jsconfig.json; VS Code does
// the same while editing). The project has no npm dependencies: TypeScript is
// fetched by npx into npm's own cache, the first time over the network.
//   node tools/typecheck.js
// ============================================================================
const path = require('path');
const { spawnSync } = require('child_process');

const r = spawnSync('npx -y -p typescript@5 tsc -p jsconfig.json --pretty false', { cwd: path.resolve(__dirname, '..'), shell: true, encoding: 'utf8' });
process.stdout.write(r.stdout + r.stderr);
if (r.status === 0) console.log('types ok');
process.exit(r.status === 0 ? 0 : 1);
