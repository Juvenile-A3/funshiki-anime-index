import test from "node:test";
import assert from "node:assert/strict";
import { applyLocalAssets, isLocalCover } from "../site/assets.mjs";
import { browserData } from "../scripts/site-data.mjs";
import { episodeProgress, findSegments, findSubjects } from "../site/domain.mjs";

const source = "https://lain.bgm.tv/pic/cover/l/example.jpg";
const image = "assets/covers/12-0123456789abcdef.webp";
const catalog = () => ({ subjects: [{ id: 12, image: source, name: "Example" }] });
const manifest = () => ({ subjects: { 12: {
  image, image_source: source, rating: { score: 8.2 }, rating_fetched_at: "2026-11-05T00:00:00Z",
} } });

test("the browser index preserves search, cover, episode and playback data without shipping summaries", () => {
  const work = {
    id: 12, name: "测试作品", original_name: "Test", aliases: [], search_aliases: ["别名"],
    platform: "TV", air_date: "2025-01-01", summary: "仅在详情页加载的简介", image,
    image_variants: [{image, width: 320, height: 450}],
    airing: {episode_count: 2, episodes: [{number: 1, broadcast_date: "2025-01-01"}], episode_dates: ["2025-01-01"]},
  };
  const bvid = "BV1234567890";
  const video = {bvid, live_date: "2025-01-03", pages: [{p: 1, cid: 123, duration: 60}]};
  const clip = {
    id: "one", bvid, subject_ids: [12], kind: "indexed", text: "新标题",
    source: {type: "library-timeline", author: "作者", original_text: "旧标题", url: "https://example.org"},
    targets: [{p: 1, cid: 123, seconds: 10, end_seconds: 20}],
  };
  const input = {schema_version: 1, subjects: [work], videos: [video], segments: [clip]};
  const extras = {settings: {}, relations: {}, about: {}};
  const build = () => browserData(input, extras);
  const {files, index, metadata} = build();
  const data = JSON.parse(files.get(index));
  const {summaries} = JSON.parse(files.get(metadata));
  assert.equal(files.get(index).includes(work.summary), false);
  assert.equal(JSON.parse(files.get(summaries[12])), work.summary);
  assert.deepEqual(findSubjects(data, "别名")[0].image_variants, work.image_variants);
  assert.deepEqual(findSegments(data, "旧标题")[0].targets, clip.targets);
  assert.equal(episodeProgress(data.subjects[0], video), "#1");
  assert.ok(clip.source.url);
  assert.equal(data.segments[0].source.url, undefined);
  assert.equal(build().metadata, metadata);
  work.summary = "更新简介";
  const updated = build();
  assert.equal(updated.index, index);
  assert.notEqual(updated.metadata, metadata);
  assert.notEqual(JSON.parse(updated.files.get(updated.metadata)).summaries[12], summaries[12]);
  work.summary = "";
  work.name = "改名";
  const renamed = build();
  assert.notEqual(renamed.index, index);
  assert.deepEqual(JSON.parse(renamed.files.get(renamed.metadata)).summaries, {});
});

test("local covers and saved ratings replace runtime external dependencies", () => {
  const result = applyLocalAssets(catalog(), manifest());
  assert.equal(result.subjects[0].image, image);
  assert.equal(result.subjects[0].rating.score, 8.2);
  assert.equal(result.subjects[0].name, "Example");
});

test("missing or changed assets require sync instead of silently hotlinking", () => {
  assert.throws(() => applyLocalAssets(catalog(), { subjects: {} }), /sync:assets/);
  const changed = catalog();
  changed.subjects[0].image = source + "?new";
  assert.throws(() => applyLocalAssets(changed, manifest()), /sync:assets/);
  const invalid = manifest();
  invalid.subjects[12].image = source;
  assert.throws(() => applyLocalAssets(catalog(), invalid), /sync:assets/);
});

test("subjects without a source cover keep the text fallback", () => {
  const empty = catalog();
  empty.subjects[0].image = "";
  const saved = manifest();
  saved.subjects[12].image_source = saved.subjects[12].image = "";
  assert.equal(applyLocalAssets(empty, saved).subjects[0].image, "");
});

test("only generated same-site image paths are accepted", () => {
  assert.ok(isLocalCover(image));
  for (const path of [source, "//evil.example/a.webp", "assets/covers/../../a.webp", "data:image/png;base64,x"]) {
    assert.equal(isLocalCover(path), false);
  }
});

test("updated remote metadata overlays the catalog without changing clip associations", () => {
  const data = catalog();
  data.segments = [{ subject_ids: [12] }];
  const saved = manifest();
  saved.subjects[12].catalog_image_source = source;
  saved.subjects[12].image_source = 'https://lain.bgm.tv/new.jpg';
  saved.subjects[12].metadata = { name: 'New title', aliases: ['Example'], quarter: '202701', id: 99 };
  saved.subjects[12].image_variants = [{ image, width: 320, height: 480 }];
  const updated = applyLocalAssets(data, saved);
  assert.equal(updated.subjects[0].name, 'New title');
  assert.equal(updated.subjects[0].id, 12);
  assert.deepEqual(updated.segments[0].subject_ids, [12]);
  assert.equal(updated.subjects[0].image_variants.length, 1);
  saved.subjects[12].image_variants[0].image = '//external.example/image.webp';
  assert.throws(() => applyLocalAssets(catalog(), saved), /sync:assets/);
});

test("reviewed release facts fill missing dates or mark announced work, with dated metadata taking precedence", () => {
  const saved = manifest();
  saved.subjects[12].metadata = {air_date: null};
  const upcoming = applyLocalAssets(catalog(), saved, {12: {upcoming: true}}).subjects[0];
  assert.equal(upcoming.upcoming, true);
  assert.equal(upcoming.air_date, null);
  assert.equal(applyLocalAssets(catalog(), saved, {12: {date: '2015-06'}}).subjects[0].air_date, '2015-06');
  saved.subjects[12].metadata.air_date = '2027-01-01';
  const dated = applyLocalAssets(catalog(), saved, {12: {upcoming: true}}).subjects[0];
  assert.equal(dated.air_date, '2027-01-01');
  assert.equal(dated.upcoming, undefined);
});
