import { mkdir, copyFile, writeFile, rm, access } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { prepareSite } from "./site-data.mjs";
import { backgroundPaths } from "../site/background.mjs";
import { mascotPaths } from "../site/mascot.mjs";
const root = fileURLToPath(new URL("../", import.meta.url));
const dist = join(root, "dist");
const {localized, files} = await prepareSite(root);
// Check all covers before replacing a previously working build. Never fetch at build time.
const covers = new Set();
for (const subject of localized.subjects) {
  if (subject.image) covers.add(subject.image);
  for (const variant of subject.image_variants) covers.add(variant.image);
}
for (const path of covers) await access(join(root, "site", path));
const artwork = [...backgroundPaths, ...mascotPaths];
for (const path of artwork) await access(join(root, "site", path));
await rm(dist, { recursive: true, force: true });
await mkdir(dist, { recursive: true });
for (const file of [
  "app.mjs",
  "pages.mjs",
  "routes.mjs",
  "about.mjs",
  "analytics.mjs",
  "domain.mjs",
  "assets.mjs",
  "background.mjs",
  "mascot.mjs",
  "style.css",
  "theme-lounge.css",
  "googlefc799318a3fb860d.html",
])
  await copyFile(join(root, "site", file), join(root, "dist", file));
await mkdir(join(dist, "assets/data"), { recursive: true });
for (const [path, text] of files) {
  const file = join(dist, path);
  if (path.endsWith("/index.html")) await mkdir(dirname(file), { recursive: true });
  await writeFile(file, text);
}
await mkdir(join(dist, "assets/covers"), { recursive: true });
await mkdir(join(dist, "assets/backgrounds"), { recursive: true });
await mkdir(join(dist, "assets/mascots"), { recursive: true });
await mkdir(join(dist, "assets/credits"), { recursive: true });
await mkdir(join(dist, "assets/fonts"), { recursive: true });
for (const name of ["club-header-600.ttf", "club-header-800.ttf", "NotoSerifSC-OFL.txt"])
  await copyFile(join(root, "site/assets/fonts", name), join(dist, "assets/fonts", name));
for (const name of ["logo.png", "favicon-head.ico", "favicon-head-16.png", "favicon-head-32.png"])
  await copyFile(join(root, "site/assets", name), join(dist, "assets", name));
for (const name of ["fanshi.webp", "recorders.webp"]) await copyFile(join(root,"site/assets/credits",name),join(dist,"assets/credits",name));
await copyFile(join(root, "site/assets/subjects.json"), join(dist, "assets/subjects.json"));
await copyFile(join(root, "site/assets/relations.json"), join(dist, "assets/relations.json"));
for (const path of covers) await copyFile(join(root, "site", path), join(dist, path));
for (const path of artwork) await copyFile(join(root, "site", path), join(dist, path));
await copyFile(
  join(root, "data/catalog.json"),
  join(root, "dist/catalog.json"),
);
await copyFile(join(root, "config/site.json"), join(root, "dist/config.json"));
await copyFile(join(root, "config/about.json"), join(dist, "about.json"));
await copyFile(join(root, "CNAME"), join(root, "dist/CNAME"));
const paths = [...files.keys()];
const pages = paths.filter(path => path.endsWith("index.html"));
const works = pages.filter(path => /^anime\/\d+\//.test(path));
const recordings = pages.filter(path => path.startsWith("video/"));
console.log(`Built ${pages.length} public pages (${works.length} works, ${recordings.length} recordings), plus 404.html, sitemap.xml and robots.txt.`);
