import { escapeHtml as esc, findHomeSubjects, paginate, timelineContributors } from "../site/domain.mjs";
import { aboutMarkup } from "../site/about.mjs";
import { card, createPages, missingMarkup, missingMeta, pagination } from "../site/pages.mjs";
import { listPath, recordingPath, workPath, VIDEO_PAGE_SIZE } from "../site/routes.mjs";

export function staticPages(data, { settings, relations, about, template, origin, index, metadata, appVersion }) {
  const pages = createPages(data, settings, relations);
  const files = new Map();
  const urls = [];
  const preloads = `<link id="site-index" rel="preload" as="fetch" href="/${index}" crossorigin fetchpriority="high" />
    <link id="site-metadata" rel="preload" as="fetch" href="/${metadata}" crossorigin />`;
  const script = `<script type="module" src="/app.mjs?v=${appVersion}"></script>`;

  function add(path, content) {
    const missing = path === null;
    const file = missing ? "404.html" : path.slice(1) + "index.html";
    const meta = missing ? missingMeta : pages.metadata(path);
    if (files.has(file) || (!missing && meta === missingMeta)) throw new Error(`无效或重复的静态页 ${file}`);
    const url = origin + path;
    const fields = {
      title: esc(meta.title), description: esc(meta.description), content,
      canonical: missing ? '<meta name="robots" content="noindex" />' : `<link rel="canonical" href="${esc(url)}" />`,
      verification: path === "/" ? '<meta name="baidu-site-verification" content="codeva-bQmCbQwesQ" />' : "",
      preloads: missing ? "" : preloads, script: missing ? "" : script,
    };
    // Substitute only template tokens, never re-interpret text from the catalog.
    files.set(file, template.replace(/\{\{(\w+)\}\}/g, (_, key) => fields[key]));
    if (!missing) urls.push(url);
  }

  function directory(section, items, size) {
    const videos = section === "videos";
    const { pages: count } = paginate(items, 1, size);
    for (let number = 1; number <= count; number++) {
      const paged = paginate(items, number, size);
      const pager = pagination(paged, n => listPath(section, n));
      const content = videos
        ? pages.videoShell({grid: paged.items.map(v => pages.videoRow(v)).join(""), pager, count: `${items.length} 期`})
        : pages.catalogShell({
            grid: paged.items.map((s, i) => card(s, i, {staticGrid: true})).join("") || '<p class="empty">近期暂无讨论，欢迎浏览所有作品。</p>',
            pager, count: `${items.length} 部`, active: section === "recent" ? "recent" : "all",
          });
      add(listPath(section, number), content);
    }
  }

  directory("recent", findHomeSubjects(data));
  directory("anime", pages.allWorks);
  directory("videos", pages.recordings, VIDEO_PAGE_SIZE);
  for (const s of pages.allWorks) add(workPath(s.id), pages.workPage(s));
  for (const v of pages.recordings) {
    if (!/^BV[\da-zA-Z]{10}$/.test(v.bvid)) throw new Error("录播编号无效");
    add(recordingPath(v), pages.videoPage(v));
  }
  add("/about/", aboutMarkup(about, timelineContributors(data)));
  add(null, missingMarkup);

  // Build time is not a reliable per-page modification date. Omit optional lastmod.
  files.set("sitemap.xml", `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map(url => `  <url><loc>${esc(url)}</loc></url>`).join("\n")}
</urlset>
`);
  files.set("robots.txt", `User-agent: *\nAllow: /\n\nSitemap: ${origin}/sitemap.xml\n`);
  return files;
}
