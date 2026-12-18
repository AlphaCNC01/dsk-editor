// ============================================================================
// The real orders folder next to the repository: every editor project in it
// (read only). Not part of the repository; tools that use it are local.
// ============================================================================
const fs = require('fs');
const path = require('path');

const ORDERS_DIR = path.resolve(__dirname, '..', '..', '..', 'дубовые столешницы JDK');

// [{ name, file, data }], sorted by name.
function orderProjects(){
  if (!fs.existsSync(ORDERS_DIR)) throw new Error(`orders folder not found: ${ORDERS_DIR}`);
  const out = [];
  for (const dir of fs.readdirSync(ORDERS_DIR, { withFileTypes: true })) {
    if (!dir.isDirectory() || !/^DSK/.test(dir.name)) continue;
    const folder = path.join(ORDERS_DIR, dir.name);
    for (const f of fs.readdirSync(folder)) {
      if (!/^DSK.*\.json$/i.test(f)) continue;
      const file = path.join(folder, f);
      let data;
      try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { continue; }
      if (data && data.fileType === 'tabletop-layout-project') out.push({ name: f.slice(0, -5), file, data });
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

module.exports = { ORDERS_DIR, orderProjects };
