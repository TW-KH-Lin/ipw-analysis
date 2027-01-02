const CACHE_NAME = "ipw-studio-v184.5";
const APP_SHELL = [
  "../workspace2/label-table-view.js?v=1",
  "../vendor/exceljs.min.js", "../workspace2/complaint-export.js?v=1",
  '../workspace2/complaint-import-core.js?v=8',
  '../workspace2/complaint-label-import.js?v=13',
  '../workspace2/report-import/report-parser.js?v=3',
  '../workspace2/report-import/vendor/msgreader.esm.js',
  '../workspace2/report-import/vendor/pdf.min.js',
  '../workspace2/report-import/vendor/pdf.worker.min.js',

  "../workspace2/roll-plan-reference.js?v=1",
  "../workspace2/complaint-roll-plan.js?v=1",
  "../workspace2/complaint-region.js?v=4",
  "../workspace2/complaint-comparison.js?v=2",
  "../workspace2/complaint-context.js?v=6", "../workspace2/complaint-contract.js",
  "../images/correlation-overall-guide.png",
  "../images/correlation-zone-guide.png",
  "./index.html",
  "../workspace/workspace.css?v=2",
  "./studio.js?v=184.5", "./studio.css?v=184.5",
  "./guide/guide.js?v=1", "./guide/topics.json?v=1", "../workspace2/workspace2.css?v=53",
  "../analysis.js?v=12", "../analysis.js?v=13", "../analysis.js?v=17", "../data-management.js?v=5",
  "../workspace2/workbook-comparison.js?v=2",
  "./manifest.webmanifest",
  "../iphone.css?v=27",
  "./lab.js?v=184.4", "./lab-stats.js?v=184", "./lab-selection.js?v=184.4",
  "./value-band.js?v=184.2",
  "./engine.js?v=184.4", "./plots.js?v=184.2", "./plot-renderer.js?v=184.2",
  "../xlsx-write-worker.js?v=1",
  "../workspace2/zone-profile.js?v=1",
  "../structured-correlation.js?v=10",
  "../lot-classification.js?v=2",
  "../foldable-ui.js?v=7",
  "../local-preferences.js?v=1",
  "../analysis.js?v=22",
  "../v90-analysis.js?v=7",
  "../clean-data.js?v=6",
  "../data-management.js?v=7",
  "../vendor/xlsx.full.min.js",
  "../icons/ipw-180.png",
  "../icons/ipw-192.png",
  "../icons/ipw-512.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll([...new Set(APP_SHELL.map(path => new URL(path, self.location.href).href))])));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith("ipw-studio-") && key !== CACHE_NAME).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("message", (event) => {
  if (event.data?.type === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || isWorkbookRequest(url)) return;

  if (request.mode === "navigate") {
    event.respondWith(fetch(request).catch(async () => (await caches.open(CACHE_NAME)).match("./index.html")));
    return;
  }

  event.respondWith(
    caches.open(CACHE_NAME).then((cache) => cache.match(request)).then((cached) => cached || fetch(request).then((response) => {
      if (response.ok) {
        const copy = response.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
      }
      return response;
    }))
  );
});

function isWorkbookRequest(url) {
  return /\/data\//i.test(url.pathname) || /\.(?:xlsx|xlsm|xlsb|xls)$/i.test(url.pathname);
}
