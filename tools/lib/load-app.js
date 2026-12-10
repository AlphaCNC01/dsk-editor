// ============================================================================
// Loads the app's geometry scripts (js/core/*, js/elements/*) into a Node vm
// sandbox, in the same order index.html loads them, so tools can read the
// exact same Elements registry the browser builds. No DOM: a stub `document`
// returns null for every lookup, which the element files already tolerate.
// ============================================================================
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..', '..');

// Script paths from index.html, in order, limited to the geometry layer
// (core + elements). Reading them from index.html rather than a second list
// means a file that isn't registered there isn't loaded here either.
function geometryScripts(){
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const srcs = [...html.matchAll(/<script[^>]*\bsrc="([^"]+)"/g)].map(m => m[1]);
  return srcs.filter(s => s.startsWith('js/core/') || s.startsWith('js/elements/'));
}

function loadApp(){
  const stubDocument = {
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: () => ({ style: {}, appendChild(){}, setAttribute(){} }),
  };
  const context = vm.createContext({ console, document: stubDocument, Math, JSON });
  context.window = context;
  for (const rel of geometryScripts()) {
    const code = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    vm.runInContext(code, context, { filename: rel });
  }
  // Top-level const/let of classic scripts live in the context's shared
  // lexical scope, not on the global object: read them back by evaluation.
  const get = (name) => vm.runInContext(`typeof ${name} === 'undefined' ? undefined : ${name}`, context);
  return { context, get, ROOT };
}

module.exports = { loadApp, geometryScripts, ROOT };
