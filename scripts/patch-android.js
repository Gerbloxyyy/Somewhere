// Adds the camera permission so the photo picker can offer "Take photo".
const fs = require("fs");
const path = require("path");
const file = path.join(__dirname, "..", "android", "app", "src", "main", "AndroidManifest.xml");
if (!fs.existsSync(file)) {
  console.error("android/ not found. Run `npm run android:add` first.");
  process.exit(1);
}
let xml = fs.readFileSync(file, "utf8");
const perms = [
  '<uses-permission android:name="android.permission.CAMERA" />',
  '<uses-feature android:name="android.hardware.camera" android:required="false" />',
];
for (const p of perms) {
  if (!xml.includes(p)) xml = xml.replace("<application", p + "\n    <application");
}
fs.writeFileSync(file, xml);
console.log("AndroidManifest.xml patched.");
