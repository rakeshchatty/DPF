
const fs = require("fs");
const path = require("path");

const dist = path.join(__dirname, "../dist");
const indexPath = path.join(dist, "index.html");

if (!fs.existsSync(indexPath)) {
  throw new Error("dist/index.html not found. Run Expo web export first.");
}

let html = fs.readFileSync(indexPath, "utf8");

const pwaTags = `
    <meta name="theme-color" content="#0B1B2B" />
    <meta name="apple-mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
    <meta name="apple-mobile-web-app-title" content="DPF Care" />
    <link rel="manifest" href="/manifest.json" />
    <link rel="apple-touch-icon" href="/icons/icon-192.png" />
`;

if (!html.includes('rel="manifest"')) {
  html = html.replace("</head>", `${pwaTags}\n  </head>`);
}

const swRegistration = `
<script>
  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("/sw.js")
        .catch(error => console.error("PWA service worker:", error));
    });
  }
</script>
`;

if (!html.includes('navigator.serviceWorker.register')) {
  html = html.replace("</body>", `${swRegistration}\n</body>`);
}

fs.writeFileSync(indexPath, html);

console.log("DPF Care PWA metadata added.");

console.log("PWA files:");
for (const file of [
  "manifest.json",
  "sw.js",
  "icons/icon-192.png",
  "icons/icon-512.png",
  "icons/icon-maskable-512.png"
]) {
  const filePath = path.join(dist, file);
  if (!fs.existsSync(filePath)) {
    throw new Error(`Missing PWA file: ${file}`);
  }
  console.log(`OK: ${file}`);
}
