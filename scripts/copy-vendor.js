// Copies Leaflet into www/vendor so the app bundles it (no CDN needed).
const fs = require("fs");
const path = require("path");
const src = path.join(__dirname, "..", "node_modules", "leaflet", "dist");
const dest = path.join(__dirname, "..", "www", "vendor", "leaflet");
if (!fs.existsSync(src)) {
  console.error("Leaflet not found. Run `npm install` first.");
  process.exit(1);
}
fs.rmSync(dest, { recursive: true, force: true });
fs.mkdirSync(dest, { recursive: true });
for (const f of ["leaflet.js", "leaflet.css"]) fs.copyFileSync(path.join(src, f), path.join(dest, f));
console.log("Leaflet copied to www/vendor/leaflet");
