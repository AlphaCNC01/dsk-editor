// Service worker DSK Editor.
// Strategy: stale-while-revalidate. A file is served from the cache immediately (works
// offline) and refreshed in the background when the network is available — the fresh
// version shows up on the next open. So there is no need to bump the version on every
// release. Change CACHE_VERSION only to force a cache reset (e.g. files were renamed/removed).
const CACHE_VERSION = 'v12';
const CACHE = 'dsk-editor-' + CACHE_VERSION;

const PRECACHE = [
  "./",
  "css/mobile.css",
  "css/styles.css",
  "favicon.svg",
  "geometry-editor/index.html",
  "geometry-editor/js/canvas.js",
  "geometry-editor/js/doc.js",
  "geometry-editor/js/library.js",
  "geometry-editor/js/main.js",
  "geometry-editor/js/ops.js",
  "geometry-editor/js/panels.js",
  "geometry-editor/js/sheet-view.js",
  "geometry-editor/js/project-fs.js",
  "geometry-editor/js/shape-ops.js",
  "geometry-editor/js/snap.js",
  "geometry-editor/js/svg-import.js",
  "geometry-editor/js/tools.js",
  "geometry-editor/js/viewport.js",
  "geometry-editor/styles.css",
  "icons/icon-192.png",
  "icons/icon-512.png",
  "index.html",
  "js/core/cable-targets.js",
  "js/core/drawing.js",
  "js/core/drawing-stamp.js",
  "js/core/element-file.js",
  "js/core/element-sheet.js",
  "js/core/elements.js",
  "js/core/holes.js",
  "js/core/shapes.js",
  "js/core/geo.js",
  "js/core/layers.js",
  "js/core/project.js",
  "js/core/routing.js",
  "js/core/channel-router.js",
  "js/core/validate.js",
  "js/elements/logic/cable-channels.js",
  "js/elements/logic/placement.js",
  "js/elements/logic/tabletop.js",
  "js/elements/logic/underframe.js",
  // Element data files: kept in sync by tools/register-elements.js and the geometry editor.
  // elements:begin
  "js/elements/underframe.js",
  "js/elements/pult.js",
  "js/elements/wireless-charger.js",
  "js/elements/outlet-block.js",
  "js/elements/phone-stand.js",
  "js/elements/tray.js",
  "js/elements/pullout.js",
  "js/elements/usb-charger.js",
  "js/elements/usb-hub.js",
  "js/elements/cable-pocket.js",
  "js/elements/pc-holder.js",
  "js/elements/light.js",
  "js/elements/light-psu.js",
  "js/elements/light-button.js",
  "js/elements/through-cutout.js",
  // elements:end
  "js/export/dxf.js",
  "js/export/gcode-arcs.js",
  "js/export/gcode-geometry.js",
  "js/export/gcode-machine.js",
  "js/export/gcode-offset.js",
  "js/export/gcode-preview.js",
  "js/export/gcode-post.js",
  "js/export/gcode-profile.js",
  "js/export/gcode-toolpath.js",
  "js/export/gcode.js",
  "js/export/png.js",
  "js/export/svg.js",
  "js/render/dimensions.js",
  "js/render/svg.js",
  "js/ui/app-projects-folder.js",
  "js/ui/app-project.js",
  "js/ui/app-render.js",
  "js/ui/app-select.js",
  "js/ui/app-checks.js",
  "js/ui/app-history.js",
  "js/ui/app-state.js",
  "js/ui/configurator-import.js",
  "js/ui/element-managers.js",
  "js/ui/field-helpers.js",
  "js/ui/instance-list.js",
  "js/ui/zoom.js",
  "manifest.webmanifest",
  "vendor/clipper.min.js",
  "vendor/cavalier-contours.min.js",
  "vendor/codemirror/codemirror.min.css",
  "vendor/codemirror/codemirror.min.js",
  "vendor/codemirror/dracula.min.css",
  "vendor/codemirror/javascript.min.js",
  "vendor/codemirror/matchbrackets.min.js",
  "vendor/decimal.min.js",
  "icons/icon-maskable-512.png"
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) =>
      // one by one, so a missing file doesn't break the whole install;
      // cache: 'reload' bypasses the browser's HTTP cache so a new cache
      // version never gets filled with stale copies
      Promise.all(PRECACHE.map((url) => cache.add(new Request(url, { cache: 'reload' })).catch(() => {})))
    ).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('dsk-editor-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const cached = await cache.match(req, { ignoreSearch: true });
      const network = fetch(req).then((res) => {
        if (res && res.ok) cache.put(req, res.clone());
        return res;
      }).catch(() => null);
      if (cached) { event.waitUntil(network); return cached; }
      const res = await network;
      if (res) return res;
      // offline and not cached: page navigations fall back to the main page
      if (req.mode === 'navigate') { const home = await cache.match('./'); if (home) return home; }
      return new Response('Офлайн, файла нет в кэше', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    })
  );
});
