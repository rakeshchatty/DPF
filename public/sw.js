
const CACHE_NAME = "dpf-care-shell-v1";

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      await self.clients.claim();
    })()
  );
});

// Do not cache authenticated API responses, customer records,
// inspection data, signatures, PDFs or payment information.
