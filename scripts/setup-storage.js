const fs = require("fs");
const path = require("path");

const root = path.resolve(process.cwd(), process.env.APP_STORAGE_PATH || "./storage");
const dirs = [
  root,
  path.join(root, "pdfs", "original"),
  path.join(root, "voters", "images"),
  path.join(root, "voters", "thumbnails"),
  path.join(root, "imports"),
  path.join(root, "temp"),
  path.join(root, "temp", "search"),
];

for (const dir of dirs) {
  fs.mkdirSync(dir, { recursive: true });
  const keep = path.join(dir, ".gitkeep");
  if (!fs.existsSync(keep)) fs.writeFileSync(keep, "");
}

console.log("Storage directories ready at", root);
