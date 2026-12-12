import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { prepareSite, checkReferences } from "../scripts/site-data.mjs";
import { findSubjects, recordingKinds, preferredPlaybackTarget, videoUrl } from "../site/domain.mjs";
import { listUrl, readRoute, recordingPath, seriesPath } from "../site/routes.mjs";

const root = new URL("../", import.meta.url);
const origin = "https://" + (await readFile(new URL("CNAME", root), "utf8")).trim();
const settings = JSON.parse(await readFile(new URL("config/site.json", root), "utf8"));
const { localized, files } = await prepareSite(fileURLToPath(root));
const page = path => files.get(path.slice(1) + "index.html");

test("verification files and first row cover loading are preserved on static builds", async () => {
  assert.match(page("/"), /<head>[\s\S]*<meta name="baidu-site-verification" content="codeva-bQmCbQwesQ" \/>[\s\S]*<\/head>/);
  const file = "googlefc799318a3fb860d.html";
  assert.equal((await readFile(new URL("site/" + file, root), "utf8")).trim(), "google-site-verification: " + file);
  const grid = page("/anime/").split('class="anime-card"').slice(1);
  assert.ok(grid.length >= 5);
  assert.doesNotMatch(grid.slice(0, 2).join(""), /scripting: enabled/);
  assert.match(grid[2], /scripting: enabled.*max-width: 700px/);
  assert.match(grid[4], /scripting: enabled.*max-width: 1000px/);
});

test("orphaned covers, snapshots and config references fail the public build", () => {
  const inputs = {settings, manifest: {subjects: {}}, relations: {}, overrides: {}, covers: []};
  for (const invalid of [{relations: {400602: {series: [-1]}}}, {manifest: {subjects: {"-1": {}}}},
    {overrides: {"-1": {}}}, {covers: ["orphan.webp"]}]) {
    assert.throws(() => checkReferences(localized, {...inputs, ...invalid}), /公开目录|未使用/);
  }
});

test("all sitemap entries have static content, self-canonicals and crawlable paths from home", () => {
  const urls = [...files.get("sitemap.xml").matchAll(/<loc>(.*?)<\/loc>/g)].map(m => m[1]);
  assert.ok(files.get("robots.txt").includes(`Sitemap: ${origin}/sitemap.xml`));
  assert.equal(new Set(urls).size, urls.length);
  const published = new Set([...files.keys()].filter(k => k.endsWith("index.html"))
    .map(k => origin + "/" + k.slice(0, -"index.html".length)));
  assert.deepEqual(new Set(urls), published);
  const reached = new Set(["/"]);
  for (const path of reached) {
    const html = page(path);
    assert.ok(html, `missing internal destination ${path}`);
    assert.ok(html.includes(`<link rel="canonical" href="${origin}${path}"`), path);
    assert.equal(html.match(/rel="canonical"/g)?.length, 1, path);
    assert.match(html, /<title>[^<]+<\/title>/, path);
    assert.match(html, /<meta name="description" content="[^"]+"/, path);
    assert.match(html, /<main [^>]*>[\s\S]*<h1>.+?<\/h1>/, path);
    assert.doesNotMatch(html, /href="#\/|name="robots" content="noindex"|正在打开杂谈档案/, path);
    for (const [, href] of html.matchAll(/<a [^>]*href="(\/[^"]*)"/g)) {
      assert.match(href, /^\/(?:[\w/]+)?(?:#series)?$/, path);
      reached.add(href.split("#")[0]);
    }
  }
  assert.deepEqual(new Set([...reached].map(p => origin + p)), published);
  const missing = files.get("404.html");
  assert.match(missing, /name="robots" content="noindex"/);
  assert.doesNotMatch(missing, /rel="canonical"|app\.mjs/);
});

test("only public detail pages exist and pre-rendered clips preserve Bilibili targets", () => {
  const works = findSubjects(localized);
  const visible = localized.videos.filter(v =>
    !recordingKinds(v).some(kind => settings.hidden_recording_kinds.includes(kind)));
  const paths = [...files.keys()];
  assert.equal(paths.filter(p => /^anime\/\d+\/index\.html$/.test(p)).length, works.length);
  assert.equal(paths.filter(p => /^video\//.test(p)).length, visible.length);
  for (const v of visible) {
    const html = page(`/video/${v.bvid}/`);
    assert.ok(html, v.bvid);
    assert.equal(html.match(/class="clip-link"/g)?.length ?? 0,
      localized.segments.filter(e => e.bvid === v.bvid).length, v.bvid);
  }
  for (const work of works) {
    const html = page(`/anime/${work.id}/`);
    assert.ok(html, String(work.id));
    assert.equal(html.match(/class="clip-link"/g)?.length, work.segments.length);
    for (const entry of work.segments) {
      const target = preferredPlaybackTarget(entry, false);
      const url = videoUrl(entry.playback_bvid || entry.bvid, target.p, target.seconds);
      assert.ok(html.includes(`href="${url.replaceAll("&", "&amp;")}"`), entry.id);
    }
  }
  assert.match(page("/anime/400602/"), /<title>[^<]*葬送的芙莉莲[^<]*2023 年 TV 动画/);
  assert.match(page("/anime/305429/"), /<title>[^<]*葬送的芙莉莲[^<]*2020 年 漫画/);
});

test("legacy URLs, pagination and temporary filters resolve without exposing searches to HTTP", () => {
  const route = path => readRoute(new URL(path, origin));
  assert.equal(route("/#/anime/400602").id, route("/anime/400602/").id);
  assert.equal(route("/#/about").page, route("/about/").page);
  assert.equal(route("/#/series/400602").page, route(seriesPath(400602)).page);
  const screening = recordingPath({bvid: "BV1wPxbzeEpw"}, true);
  assert.equal(route(screening).params.get("type"), "screening");
  assert.equal(route("/#/video/BV1wPxbzeEpw?type=screening").id, route(screening).id);
  for (const [section, path] of [["anime","/anime/page/2/"],["videos","/videos/page/2/"],["anime","/page/2/"]]) {
    const {params} = route(path);
    assert.equal(listUrl(section, params, Number(params.get("page"))), path);
  }
  const query = new URLSearchParams({quick:"all", q:"作品 #? &", year:"2023"});
  const url = new URL(listUrl("anime", query, 3), origin);
  assert.equal(url.pathname + url.search, "/");
  assert.equal(readRoute(url).params.get("q"), query.get("q"));
  assert.equal(readRoute(url).params.get("page"), "3");
  assert.equal(route("/anime/400602/extra/").page, "missing");
});
