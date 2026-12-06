
const sharp = require("sharp");
const path = require("path");
const fs = require("fs");

const source = path.join(__dirname, "../assets/dpf-app-icon.png");
const output = path.join(__dirname, "../public/icons");

fs.mkdirSync(output, { recursive: true });

async function generate() {
  await sharp(source)
    .resize(192, 192, { fit: "contain" })
    .png()
    .toFile(path.join(output, "icon-192.png"));

  await sharp(source)
    .resize(512, 512, { fit: "contain" })
    .png()
    .toFile(path.join(output, "icon-512.png"));

  await sharp(source)
    .resize(512, 512, { fit: "contain" })
    .png()
    .toFile(path.join(output, "icon-maskable-512.png"));

  console.log("DPF Care PWA icons generated successfully.");
}

generate().catch((error) => {
  console.error(error);
  process.exit(1);
});
