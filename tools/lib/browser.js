// ============================================================================
// Minimal headless Chrome/Edge driver over the DevTools protocol (Node 22+
// global WebSocket, no dependencies): open a file:// page, collect console
// errors and uncaught exceptions, evaluate expressions.
// ============================================================================
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const CANDIDATES = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean);

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// Starts the browser with a fresh profile on a port it picks itself (read
// back from DevToolsActivePort: no collisions with a port still held by a
// browser that is shutting down). Returns null if it doesn't come up.
async function launch(exe){
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'dsk-cdp-'));
  const proc = spawn(exe, [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    '--allow-file-access-from-files', '--no-first-run', '--no-default-browser-check', 'about:blank',
  ], { stdio: 'ignore' });
  const portFile = path.join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 100; i++) {
    await sleep(150);
    try {
      const port = parseInt(fs.readFileSync(portFile, "utf8"), 10); // first line: the port
      const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      if (targets.some(t => t.type === 'page')) return { proc, profile, targets };
    } catch {}
  }
  proc.kill();
  await sleep(300);
  try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
  return null;
}

async function openPage(file, { wait = 1500 } = {}){
  const exe = CANDIDATES.find(p => fs.existsSync(p));
  if (!exe) throw new Error('Chrome/Edge not found (set CHROME_PATH)');
  const started = (await launch(exe)) || (await launch(exe));
  if (!started) throw new Error('browser did not start');
  const { proc, profile, targets } = started;
  const page = targets.find(t => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });

  let id = 0;
  const pending = new Map();
  const errors = [];
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); return; }
    if (msg.method === 'Runtime.exceptionThrown') {
      const d = msg.params.exceptionDetails;
      errors.push(`exception: ${(d.exception && d.exception.description) || d.text} (${d.url || ''}:${d.lineNumber})`);
    }
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
      errors.push('console.error: ' + msg.params.args.map(a => a.value ?? a.description).join(' '));
    }
    if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') {
      errors.push(`log: ${msg.params.entry.text} ${msg.params.entry.url || ''}`);
    }
  };
  const send = (method, params = {}) => new Promise(res => {
    const mid = ++id; pending.set(mid, res); ws.send(JSON.stringify({ id: mid, method, params }));
  });
  await send('Runtime.enable');
  await send('Log.enable');
  await send('Page.enable');
  const url = 'file:///' + path.resolve(file).split(path.sep).join('/');
  await send('Page.navigate', { url });
  await sleep(wait);

  async function evaluate(expression){
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.result.exceptionDetails) {
      const d = r.result.exceptionDetails;
      throw new Error((d.exception && d.exception.description) || d.text);
    }
    return r.result.result.value;
  }
  async function close(){
    try { await send('Browser.close'); } catch {}
    ws.close();
    proc.kill();
    await sleep(300);
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
  }
  return { evaluate, errors, close, send };
}

module.exports = { openPage, sleep };
