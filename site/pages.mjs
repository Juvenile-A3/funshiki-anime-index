import {
  escapeHtml as esc, preferredPlaybackTarget, episodeProgress, segmentTimeRange,
  videoUrl, isIndexedSegment, recordingDate as dateOf, recordingKinds, recordingView,
  recordingEntries, compareSegmentStart, programNames, screeningSubjectIds, totalDuration,
  findHomeSubjects, indexWorkRelations, clipSeriesRepresentative, categories, subjectCategory,
  recordingCoverage, sortRecordings,
} from "./domain.mjs";
import { isLocalCover } from "./assets.mjs";
import { readRoute, workPath, seriesPath, recordingPath } from "./routes.mjs";

export const external = (href, label, cls = "") =>
  `<a class="${cls}" href="${esc(href)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
const pill = (label, cls = "") =>
  `<span class="pill ${cls}">${esc(label)}</span>`;
export const formatDate = (d) => d?.replaceAll("-", ".") || "日期待核实";
export const formatSummary = (value) =>
  esc(value.split("[简介原文]")[0].trimEnd()).replace(/(?:\r\n|\r|\n)+/g, "<br>");
const shortDate = (d) => d ? formatDate(d).slice(2) : "日期待核实";
const shortTitle = (title) => title.replace(/^【[^】]*】\s*/, "");
export function cover(s, cls = "", eager = false, sizes = "(max-width: 640px) 46vw, (max-width: 1024px) 30vw, 280px", deferMedia = "") {
  const variants = (s.image_variants || []).filter(v => isLocalCover(v.image));
  const url = variants[0]?.image || (isLocalCover(s.image) ? s.image : "");
  const responsive = variants.length ? `srcset="${variants.map(v => `/${esc(v.image)} ${v.width}w`).join(", ")}" sizes="${sizes}" width="${variants[0].width}" height="${variants[0].height}"` : "";
  let image = url ? `<img src="/${esc(url)}" ${responsive} alt="${esc(s.name)}封面" loading="${eager ? "eager" : "lazy"}" decoding="async">` : "";
  // Native lazy loading may fetch several rows while the search index is loading.
  // A transparent source reserves the first row's bandwidth until the grid is interactive.
  if (image && deferMedia) {
    image = `<picture><source media="${deferMedia}" srcset="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7">${image}</picture>`;
  }
  return `<div class="cover ${cls}" style="--cover-color:${esc(s.color || "#d6d0ec")}"><span class="cover-fallback" aria-hidden="true">${esc(s.name.slice(0, 2))}</span>${image}</div>`;
}
export function releaseLabel(s) {
  if (s.air_date?.length >= 7) return `${s.air_date.slice(0, 4)} 年 ${Number(s.air_date.slice(5, 7))} 月`;
  const year = s.air_date || (s.quarter !== "999999" && s.quarter?.slice(0, 4));
  return year ? `${year} 年` : s.upcoming ? "未定档" : "日期待核实";
}
export function card(s, i, {staticGrid = false} = {}) {
  // Match the 2, 3 and 5 column layouts. No-script browsers always use the real image.
  const defer = !staticGrid || i < 2 ? "" : "(scripting: enabled)" +
    (i === 2 ? " and (max-width: 700px)" : i < 5 ? " and (max-width: 1000px)" : "");
  const counts = s.recent
    ? `<span>近 90 天 · <b>${s.recent.mentionCount}</b> 期</span>`
    : `<span><b>${s.mentionCount}</b><span class="count-unit">期</span>录播</span><span><b>${s.segments.length}</b><span class="count-unit">个</span>切片</span>`;
  return `<a class="anime-card" href="${workPath(s.id)}">${cover(s, "", i < 5, undefined, defer)}<div class="card-top"><span>${esc(releaseLabel(s))} · ${esc(categories[subjectCategory(s)])}</span></div><h3>${esc(s.name)}</h3>
    <div class="card-bottom"><span class="card-counts">${counts}</span><span class="card-date"><span class="date-prefix">最近 </span>${shortDate(s.recent?.latest || s.latest)}</span></div></a>`;
}

export function backLink(fallback, label, previous) {
  return `<a class="back" href="${esc(previous || fallback)}">← ${previous ? "返回上一页" : esc(label)}</a>`;
}

export const missingMarkup = '<div class="page-wrap empty"><h1>这份档案还不存在</h1><p>链接可能已变更，也可能暂未收录。</p><a href="/">回到作品</a></div>';
export const missingMeta = { title: "找不到这份档案 - 诶嘿漫谈部", description: "请返回作品目录，查找已收录的泛式杂谈切片。" };

export function pagination({page, pages}, urlFor) {
  if (pages <= 1) return "";
  const button = (label, target) => target === page
    ? `<button type="button" disabled>${label}</button>`
    : `<a href="${esc(urlFor(target))}" data-page="${target}">${label}</a>`;
  return `<div class="page-buttons">
    ${button("首页", 1)}${button("上一页", Math.max(1, page - 1))}
    <span aria-live="polite">第 ${page} / ${pages} 页</span>
    ${button("下一页", Math.min(pages, page + 1))}${button("末页", pages)}
  </div><form class="page-jump">
    <input name="page" type="number" inputmode="numeric" min="1" max="${pages}" required aria-label="跳转页码" placeholder="页码">
    <button type="submit">跳转</button>
  </form>`;
}

function seriesLink(id, name, suffix) {
  return `<a class="series-work" href="${seriesPath(id)}">${esc(name)}</a><span class="series-suffix">${esc(suffix)}</span>`;
}
function danmakuControl(preferDanmaku) {
  return `<label class="danmaku-control"><input type="checkbox" role="switch" id="prefer-danmaku" ${preferDanmaku ? "checked" : ""}>优先弹幕版</label>`;
}
function timelineOrderControl(timelineOrder) {
  return `<button class="timeline-order" id="timeline-order" type="button" aria-label="时间排序：${timelineOrder === "desc" ? "最新在前，点击切换为最早在前" : "最早在前，点击切换为最新在前"}"><span aria-hidden="true">${timelineOrder === "desc" ? "↓" : "↑"}</span> ${timelineOrder === "desc" ? "最新在前" : "最早在前"}</button>`;
}
function durationStat(segments) {
  const { seconds, incomplete } = totalDuration(segments);
  if (incomplete && seconds < 60) return "总时长待核实";
  if (seconds > 0 && seconds < 60) return '总时长不足 <strong>1</strong> 分钟';
  const minutes = incomplete ? Math.floor(seconds / 60) : Math.round(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const parts = [];
  if (hours) parts.push(`<strong>${hours}</strong> 小时`);
  if (!hours || minutes % 60) parts.push(`<strong>${minutes % 60}</strong> 分钟`);
  return `总时长${incomplete ? "至少" : ""} ${parts.join(" ")}`;
}

// The build and browser must agree on the published subset and every playback link.
export function createPages(data, config, snapshot) {
  const allWorks = findHomeSubjects(data, {quickFilter: "all"});
  const worksById = new Map(allWorks.map(s => [s.id, s]));
  const relations = indexWorkRelations(snapshot, worksById);
  const videos = new Map(data.videos.map(v => [v.bvid, v]));
  const video = id => videos.get(id);
  const hidden = new Set(config.hidden_recording_kinds);
  const recordingPageNames = Object.fromEntries(Object.entries(programNames).filter(([kind]) => !hidden.has(kind)));
  const recordings = sortRecordings(data.videos.filter(v => !recordingKinds(v).some(kind => hidden.has(kind))));
  const recordingsById = new Map(recordings.map(v => [v.bvid, v]));
  const byRecording = new Map(data.videos.map(v => [v.bvid, []]));
  for (const e of data.segments) byRecording.get(e.bvid).push(e);

  function metadata(pathname) {
    const { page, id, params } = readRoute({pathname, hash: ""});
    const number = params.get("page") || "1";
    const suffix = number === "1" ? "" : ` · 第 ${number} 页`;
    if (page === "home" && !params.has("quick") && suffix) return {
      title: `泛式近期热聊作品${suffix} - 诶嘿漫谈部`,
      description: `近期热聊第 ${number} 页。查看泛式近 90 天讨论的作品、录播期数和最新话题。`,
    };
    if (page === "home" && !params.has("quick")) return {
      title: "诶嘿漫谈部 - 泛式动漫杂谈切片与录播索引",
      description: "按作品、季度和录播查找泛式聊过的动画、漫画、小说和游戏。查看历次杂谈话题与时间轴，点击切片跳转到 B 站原视频。非官方粉丝整理项目。",
    };
    if (page === "home") return {
      title: `泛式聊过的作品${suffix} - 诶嘿漫谈部`,
      description: `作品目录第 ${number} 页。按录播期数浏览 ${allWorks.length} 部作品，查看每部作品的杂谈切片、录播日期与关联作品。`,
    };
    if (page === "videos") return {
      title: `泛式直播录播与切片时间轴${suffix} - 诶嘿漫谈部`,
      description: `录播目录第 ${number} 页。按日期浏览泛式的 ${recordings.length} 期录播，从杂谈回、放映会等节目进入当期切片时间轴。`,
    };
    if (page === "about") return {
      title: "关于本站与更新说明 - 诶嘿漫谈部",
      description: "了解诶嘿漫谈部的收录范围、泛式杂谈索引的整理来源、更新记录和反馈方式。本网站由粉丝制作，非官方项目。",
    };
    const s = page === "anime" && worksById.get(Number(id));
    if (s) {
      const year = s.air_date?.slice(0, 4);
      const medium = ["TV", "WEB", "OVA"].includes(s.platform) && subjectCategory(s) === "anime"
        ? `${s.platform} 动画` : s.platform || categories[subjectCategory(s)];
      const version = [year && year + " 年", medium].filter(Boolean).join(" ");
      const name = `《${s.name}》（${version}）`;
      // A screening or theme song alone doesn't imply a review of the work.
      const discussion = s.segments.filter(e => !["screening", "op_ed"].includes(video(e.bvid).kind)
        && e.source.type !== "screening-guide" && !["放映会", "OP/ED 鉴赏"].includes(e.text));
      const example = discussion.find(e => e.subject_ids.length === 1 && e.text.length >= 6
        && e.text.length <= 28 && !/https?:|[\r\n]/i.test(e.text));
      const topic = example ? `收录片段「${example.text}」。` : "";
      return {
        title: discussion.length ? `泛式聊${name}｜录播切片与时间轴 - 诶嘿漫谈部`
          : `${name}｜泛式录播切片与时间轴 - 诶嘿漫谈部`,
        description: `${name}在泛式的 ${s.mentionCount} 期录播中有 ${s.segments.length} 个相关切片。${topic}按日期查看话题和起止时间，点击切片直达 B 站原视频对应位置。`,
      };
    }
    const v = page === "video" && recordingsById.get(id);
    if (v) {
      const name = `${dateOf(v)} 泛式${recordingKinds(v).map(k => programNames[k]).join("、")}「${shortTitle(v.title)}」`;
      const entries = byRecording.get(id);
      return {
        title: `${name}｜录播时间轴 - 诶嘿漫谈部`,
        description: `${name}收录 ${entries.length} 个切片，涉及 ${new Set(entries.flatMap(e => e.subject_ids)).size} 部作品。按时间查找话题或前往 B 站观看完整录播。`,
      };
    }
    return missingMeta;
  }

  function segment(e, { contextSubject, recording = false, preferDanmaku = false } = {}) {
    const v = video(e.bvid);
    const target = preferredPlaybackTarget(e, preferDanmaku);
    const screening = v.kind === "screening" || e.source.type === "screening-guide";
    const related = !contextSubject && isIndexedSegment(e) ? [...new Set(e.subject_ids)].map(id => worksById.get(id)) : [];
    const representative = recording ? worksById.get(clipSeriesRepresentative(e.subject_ids, relations)) : null;
    const progressBadge = s => {
      const progress = !screening && episodeProgress(s, v);
      if (!progress) return "";
      const label = esc(`${s.name} · ${progress}`);
      return `<span class="episode-progress" title="${label}">${esc(progress)}</span>`;
    };
    const workLink = s => `<a href="${workPath(s.id)}">${esc(s.name)}</a>`;
    let source;
    if (contextSubject) {
      const title = esc(shortTitle(v.title));
      const sourceTitle = recordingsById.has(v.bvid)
        ? `<a class="source-video" href="${recordingPath(v)}">${title}</a>`
        : `<span class="source-video">${title}</span>`;
      source = `${sourceTitle}<time class="segment-date" datetime="${esc(dateOf(v))}">${shortDate(dateOf(v))}</time>`;
    } else if (representative) {
      const targets = relations.get(representative.id);
      const otherWorks = related.filter(s => s.id !== representative.id && !targets.has(s.id));
      source = `<span>${seriesLink(representative.id, representative.name, "系列")}</span>${otherWorks.map(workLink).join("")}`;
    } else {
      source = related.map(workLink).join("");
    }
    const progressSubjects = contextSubject ? [contextSubject] : related;
    const badges = recording && related.length > 1 ? "" : progressSubjects.map(progressBadge).join("");
    const { start, end } = segmentTimeRange(e);
    return `<article class="segment ${badges ? "has-progress" : ""} ${contextSubject ? "" : "recording-segment"}" id="${esc(e.id)}">
      <div class="segment-body"><div class="segment-heading"><h3>${external(videoUrl(e.playback_bvid || e.bvid, target.p, target.seconds), esc(e.text), "clip-link")}</h3>${badges}</div>
      <p class="segment-time-range">${esc(`${start} – ${end || "结束待核实"}`)}</p></div>
      ${source ? `<div class="segment-source">${source}</div>` : ""}</article>`;
  }
  function relatedWorks(id) {
    return [...relations.get(id)].map(target => worksById.get(target));
  }
  function relationsPanel(s) {
    const members = relatedWorks(s.id);
    if (!members.length) return "";
    const links = members.map(target => {
      const detail = [target.air_date?.slice(0, 4), target.platform].filter(Boolean).join(" · ");
      return `<a class="relation-item" href="${workPath(target.id)}" title="${esc(target.name)}">
        <div aria-hidden="true">${cover(target, "relation-cover", false, "44px")}</div>
        <div class="relation-copy"><strong>${esc(target.name)}</strong>${detail ? `<small>${esc(detail)}</small>` : ""}</div></a>`;
    }).join("");
    return `<nav id="series" class="subject-relations" aria-labelledby="relations-title">
      <div class="relations-heading"><h2 id="relations-title">关联作品</h2><span>${members.length} 部</span>
        <a class="relations-more" href="${seriesPath(s.id)}" hidden>查看全部 <span aria-hidden="true">→</span></a></div>
      <div class="relations-row">${links}</div></nav>`;
  }

  function workPage(s, { timelineOrder = "asc", preferDanmaku = false, previous, catalog = "/anime/" } = {}) {
    const score = Number(s.rating?.score);
    const rating = Number.isFinite(score) && score > 0
      ? `<span class="bangumi-rating" id="bangumi-rating" title="Bangumi 评分 · 更新于 ${esc(s.rating_fetched_at.slice(0, 10))}"><span class="rating-value"><strong>${score.toFixed(1)}</strong><small>/10</small></span></span>`
      : "";
    const segments = [...s.segments].sort((a, b) => {
      const byDate = dateOf(video(a.bvid)).localeCompare(dateOf(video(b.bvid)));
      return (timelineOrder === "asc" ? byDate : -byDate) ||
        a.bvid.localeCompare(b.bvid) ||
        compareSegmentStart(a, b);
    });
    const collections = (s.collection_bvids || []).map((bvid, i, all) =>
      external(`https://www.bilibili.com/video/${bvid}`, all.length > 1 ? `合集视频 ${i + 1}` : "合集视频", "play primary")
    ).join("");
    return `<div class="page-wrap">${backLink(catalog, "聊动画", previous)}<section class="subject-hero">${cover(s, "detail-cover", true, "(max-width: 700px) 104px, (max-width: 1000px) 226px, 272px")}<div class="subject-info"><h1>${esc(s.name)}</h1><p class="original">${esc(s.original_name)}</p><div class="subject-meta">${pill(releaseLabel(s))}${pill(categories[subjectCategory(s)])}${external(`https://bgm.tv/subject/${s.id}`, "在 Bangumi 查看")}${rating}</div>
      <div class="subject-summary"><p class="summary" id="subject-summary-text" aria-live="polite">${s.summary ? formatSummary(s.summary) : ""}</p><button class="summary-toggle" type="button" aria-expanded="false" aria-controls="subject-summary-text" hidden>展开</button></div>
      <div class="subject-numbers">
        <div class="subject-stats"><span><strong>${s.mentionCount}</strong> 期录播</span><span><strong>${segments.length}</strong> 个切片</span><span>${durationStat(segments)}</span></div>
        <div class="subject-actions"><div class="timeline-controls">${danmakuControl(preferDanmaku)}${timelineOrderControl(timelineOrder)}</div>${collections ? `<div class="collection-links">${collections}</div>` : ""}</div>
      </div></div></section>${relationsPanel(s)}<section class="timeline" aria-label="相关片段">${segments.map((e) => segment(e, { contextSubject: s, preferDanmaku })).join("")}</section></div>`;
  }

  function videoRow(v, selectedType = "all") {
    const type = recordingView(v, selectedType);
    const entries = byRecording.get(v.bvid);
    const screening = type === "screening";
    const heading = `<h2><a class="recording-link" href="${recordingPath(v, selectedType === "screening")}">${esc(shortTitle(v.title))}</a></h2>`;
    const works = screening ? screeningSubjectIds(recordingEntries(v, entries, "screening")).map(id => worksById.get(id)) : [];
    let workLinks;
    if (v.screening_series && works.length) {
      const first = works.sort((a, b) =>
        (a.air_date || "9999").localeCompare(b.air_date || "9999")
      )[0];
      workLinks = seriesLink(first.id, v.screening_series, "系列放映会");
    } else {
      workLinks = works.map(s =>
        `<a class="screening-work" href="${workPath(s.id)}"><span class="screening-name">${esc(s.name)}</span></a><span class="screening-suffix">放映会</span>`
      ).join("、");
    }
    const details = screening
      ? `<div class="screening-heading">${heading}${workLinks ? `<p>${workLinks}</p>` : ""}</div>`
      : `${heading}<div class="recording-card-bottom">${entries.length} 个切片 · ${new Set(entries.flatMap(e => e.subject_ids)).size} 部相关作品</div>`;
    return `<article class="segment recording-card"><time class="recording-date" datetime="${dateOf(v)}">${shortDate(dateOf(v))}</time>${details}</article>`;
  }

  function videoPage(v, { type = "all", preferDanmaku = false, previous } = {}) {
    const bvid = v.bvid;
    const entries = byRecording.get(bvid);
    const clips = [...recordingEntries(v, entries, type)].sort(compareSegmentStart);
    return `<div class="page-wrap">${backLink(type === "screening" ? "/videos/#?type=screening" : "/videos/", "补录播", previous)}<div class="page-title"><div class="eyebrow video-posted-date">${shortDate(dateOf(v))}</div><h1>${esc(shortTitle(v.title))}</h1><div class="recording-controls">${external(`https://www.bilibili.com/video/${bvid}/`, "打开完整录播", "text-link")}${danmakuControl(preferDanmaku)}</div></div><div class="timeline">${clips.map(e => segment(e, { recording: true, preferDanmaku })).join("")}</div></div>`;
  }

  function catalogShell({presenter = "泛式", suggestions = [], q = "", grid = "", pager = "", count = "", active}) {
    const coverage = recordingCoverage(recordingsById.values());
    return `
      <section class="club-lounge">
        <div class="lounge-search">
          <h1>想听<span>${presenter}</span><span>聊什么？</span></h1>
          <form class="search" id="search-form" role="search"${active ? " inert" : ""}>
            <i class="search-glass" aria-hidden="true"></i>
            <input id="search" type="search" aria-label="搜索作品或切片" placeholder="搜索作品或切片" value="${esc(q)}" autocomplete="off">
          </form>
          <div class="suggestions"><span>试试搜索</span>
            ${suggestions.map(name => `<button type="button" data-query="${esc(name)}">${esc(name)}</button>`).join("")}
          </div>
        </div>
        <aside class="collection-shelf" aria-label="部室收录">
          <dl class="shelf-counts">
            <div class="shelf-work"><dt><i class="media-icon disc-icon" aria-hidden="true"></i>部作品</dt><dd>${allWorks.length}</dd></div>
            <div class="shelf-recording"><dt><i class="media-icon tape-icon" aria-hidden="true"></i>期录播</dt><dd>${recordingsById.size}</dd></div>
            <div class="shelf-clip"><dt><i class="media-icon film-icon" aria-hidden="true"></i>个切片</dt><dd>${data.segments.filter(e => isIndexedSegment(e) && e.subject_ids.length).length}</dd></div>
          </dl>
          <p class="shelf-dates">收录日期　${formatDate(coverage.from)} — ${formatDate(coverage.to)}</p>
        </aside>
      </section>
      <section class="catalog-section" aria-label="作品栏目"><div class="section-head"><div class="catalog-heading"><div class="quick-filters" id="catalog-tabs" aria-label="作品栏目"><a href="/" data-quick-filter="recent"${active === "recent" ? ' class="active" aria-current="page"' : ""}>近期热聊</a><button type="button" data-quick-filter="time-machine">时光机</button><button type="button" data-quick-filter="satellite">新作卫星</button><a href="/anime/" data-quick-filter="all"${active === "all" ? ' class="active" aria-current="page"' : ""}>所有作品</a><span id="result-count" class="result-count" role="status">${count}</span></div></div><div class="catalog-controls" aria-label="作品筛选">
        <div class="facet-control"><button type="button" class="facet-toggle" id="type-toggle" aria-controls="type-options"></button><button type="button" class="facet-clear" id="clear-type" aria-label="清除类型筛选" hidden>×</button></div>
        <div class="facet-control"><button type="button" class="facet-toggle" id="date-toggle" aria-controls="date-options"></button><button type="button" class="facet-clear" id="clear-date" aria-label="清除日期筛选" hidden>×</button></div>
      </div></div>
      <div class="facet-panel" id="type-options" role="group" aria-label="作品类型"></div>
      <div class="facet-panel date-panel" id="date-options" role="group" aria-label="年份和季度" hidden></div>
      <div id="anime-grid" class="anime-grid">${grid}</div><nav class="pagination" id="pagination" aria-label="作品分页">${pager}</nav></section><section id="segment-results" class="search-segments" hidden aria-label="匹配的切片"></section>`;
  }

  function videoShell({presenter = "泛式", grid = "", pager = "", count = ""}) {
    return `<div class="page-wrap"><div class="page-title video-page-title"><div class="video-title-copy"><h1>想回顾<span class="host-name">${presenter}</span>哪期直播？</h1><div class="quick-filters video-type-filters" aria-label="录播分类"><button type="button" data-video-type="all">全部录播</button>${Object.entries(recordingPageNames).map(([kind,name]) => `<button type="button" data-video-type="${kind}">${esc(name)}</button>`).join("")}<span id="video-result-count" class="result-count" role="status">${count}</span></div></div><div class="facet-control"><button type="button" class="facet-toggle" id="video-quarter" aria-controls="video-quarters" aria-expanded="false"></button><button type="button" class="facet-clear" id="clear-video-date" aria-label="清除录播日期筛选" hidden>×</button></div></div>
      <div class="facet-panel date-panel" id="video-quarters" role="group" aria-label="录播年份和季度" hidden></div>
      <div class="timeline recording-grid" id="video-list">${grid}</div><nav class="pagination" id="pagination" aria-label="录播分页">${pager}</nav></div>`;
  }

  return {
    allWorks, worksById, recordings, recordingsById, recordingPageNames, relatedWorks,
    metadata, segment, workPage, videoPage, videoRow, catalogShell, videoShell,
  };
}
