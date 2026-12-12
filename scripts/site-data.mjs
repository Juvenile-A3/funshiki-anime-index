import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { assertPublicCatalog } from "./public-catalog.mjs";
import { validateCatalog } from "../site/domain.mjs";
import { applyLocalAssets } from "../site/assets.mjs";
import { staticPages } from "./static-pages.mjs";

const digest = text => createHash("sha256").update(text).digest("hex").slice(0, 16);

// Keep the public source catalog intact. Only the browser's copy is compacted.
export function browserData(localized, {settings, relations, about}) {
  const files = new Map();
  function add(name, value) {
    const text = JSON.stringify(value);
    const path = `assets/data/${name}-${digest(text)}.json`;
    files.set(path, text);
    return path;
  }
  const summaries = {};
  const subjects = localized.subjects.map(subject => {
    const {summary, airing, image, ...work} = subject;
    if (summary) summaries[work.id] = add(String(work.id), summary);
    if (!work.image_variants.length) work.image = image;
    if (airing) {
      const {end, confirmed_end, episode_count, episodes} = airing;
      work.airing = {end, confirmed_end, episode_count, episodes};
    }
    return work;
  });
  const segments = localized.segments.map(entry => {
    const {type, author, original_text} = entry.source;
    return {...entry, source: {type, author, original_text}};
  });
  const catalog = {schema_version: localized.schema_version, subjects, videos: localized.videos, segments};
  validateCatalog(catalog);
  const index = add("index", catalog);
  const {hidden_recording_kinds, time_machine, analytics} = settings;
  const metadata = add("metadata", {
    config: {hidden_recording_kinds, time_machine, analytics}, relations, about, summaries,
  });
  return {files, index, metadata};
}

// The repository and exported JSON are public too. Reject stale data before building.
export function checkReferences(catalog, {settings, manifest, relations, overrides, covers}) {
  const ids = new Set(catalog.subjects.map(s => String(s.id)));
  const clips = new Set(catalog.segments.map(e => e.id));
  const check = id => {
    if (!ids.has(String(id))) throw new Error("作品资料超出公开目录，请同步资料后重试");
  };
  for (const map of [manifest.subjects, relations, settings.release_facts, overrides]) {
    Object.keys(map).forEach(check);
  }
  for (const {direct = [], series = []} of Object.values(relations)) {
    direct.forEach(([id]) => check(id));
    series.forEach(check);
  }
  const {completed, ongoing, context_only} = settings.time_machine;
  completed.forEach(check);
  ongoing.forEach(check);
  for (const [id, rules] of Object.entries(context_only)) {
    check(id);
    for (const rule of rules) {
      check(rule.anime);
      if (rule.segments.some(s => !clips.has(s))) throw new Error("时光机引用了目录外的切片");
    }
  }
  const images = new Set();
  for (const entry of Object.values(manifest.subjects)) {
    if (entry.image) images.add(entry.image);
    for (const v of entry.image_variants || []) images.add(v.image);
  }
  if (covers.some(file => file.endsWith(".webp") && !images.has("assets/covers/" + file))) {
    throw new Error("封面目录包含未使用的图片，请同步封面后重试");
  }
}

// Dev and Pages use identical URLs and payloads.
export async function prepareSite(root) {
  const read = path => readFile(join(root, path), "utf8");
  const json = async path => JSON.parse(await read(path));
  const catalog = await json("data/catalog.json");
  assertPublicCatalog(catalog);
  validateCatalog(catalog);
  const settings = await json("config/site.json");
  const manifest = await json("site/assets/subjects.json");
  const relations = await json("site/assets/relations.json");
  checkReferences(catalog, {settings, manifest, relations,
    overrides: await json("config/subject-overrides.json"),
    covers: await readdir(join(root, "site/assets/covers"))});
  const localized = applyLocalAssets(catalog, manifest, settings.release_facts);
  validateCatalog(localized);
  const extras = {
    settings, relations, about: await json("config/about.json"),
  };
  const {files, index, metadata} = browserData(localized, extras);
  const html = staticPages(localized, {
    ...extras, index, metadata, template: await read("site/index.html"),
    origin: `https://${(await read("CNAME")).trim()}`,
    appVersion: digest(await read("site/app.mjs")),
  });
  for (const [path, text] of html) files.set(path, text);
  return {localized, files};
}
