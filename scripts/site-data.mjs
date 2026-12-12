import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { assertPublicCatalog } from "./public-catalog.mjs";
import { validateCatalog } from "../site/domain.mjs";
import { applyLocalAssets } from "../site/assets.mjs";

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

// Dev and Pages use identical URLs and payloads.
export async function prepareSite(root) {
  const read = path => readFile(join(root, path), "utf8");
  const json = async path => JSON.parse(await read(path));
  const catalog = await json("data/catalog.json");
  assertPublicCatalog(catalog);
  validateCatalog(catalog);
  const settings = await json("config/site.json");
  const manifest = await json("site/assets/subjects.json");
  const localized = applyLocalAssets(catalog, manifest, settings.release_facts);
  validateCatalog(localized);
  const {files, index, metadata} = browserData(localized, {
    settings, relations: await json("site/assets/relations.json"), about: await json("config/about.json"),
  });
  const html = (await read("site/index.html"))
    .replace("{{index}}", index)
    .replace("{{metadata}}", metadata)
    .replace("{{appVersion}}", digest(await read("site/app.mjs")));
  files.set("index.html", html);
  return {localized, files};
}
