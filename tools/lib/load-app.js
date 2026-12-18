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
function allScripts(){
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  return [...html.matchAll(/<script[^>]*\bsrc="([^"]+)"/g)].map(m => m[1]);
}
const geometryScripts = () => allScripts().filter(s => s.startsWith('js/core/') || s.startsWith('js/elements/'));
// Everything that works without a page: a project file or an ERP card in,
// drawing, checks and G-code out (see tools/lib/output.js). Left out: the
// form, and the PNG export, which draws on a canvas.
const headlessScripts = () => allScripts().filter(s =>
  s === 'js/ui/configurator-import.js' || !(s.startsWith('js/ui/') || s === 'js/export/png.js'));

function loadApp(scripts = geometryScripts()){
  const stubDocument = {
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: () => ({ style: {}, appendChild(){}, setAttribute(){} }),
  };
  // Clipper picks its rounding by the browser: the same as in Chrome.
  const navigator = { userAgent: 'Chrome' };
  const context = vm.createContext({ console, document: stubDocument, navigator, atob, btoa, TextDecoder, TextEncoder });
  context.window = context;
  for (const rel of scripts) {
    const code = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    vm.runInContext(code, context, { filename: rel });
  }
  // Top-level const/let of classic scripts live in the context's shared
  // lexical scope, not on the global object: read them back by evaluation.
  const get = (name) => vm.runInContext(`typeof ${name} === 'undefined' ? undefined : ${name}`, context);
  // Runs a function in the app's scope, like page.evaluate in a browser:
  // plain data in, plain data out.
  const call = (fn, ...args) => {
    const out = vm.runInContext(`JSON.stringify((${fn})(${args.map(a => JSON.stringify(a)).join(', ')}))`, context);
    return out === undefined ? undefined : JSON.parse(out);
  };
  return { context, get, call, ROOT };
}

const loadHeadless = () => loadApp(headlessScripts());

module.exports = { loadApp, loadHeadless, geometryScripts, ROOT };
