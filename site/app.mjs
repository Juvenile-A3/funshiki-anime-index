import {
  escapeHtml as esc,
  segmentTimeRange, preferredPlaybackTarget, totalDuration, episodeProgress, findSegments,
  findSubjects, findHomeSubjects, catalogFilters, subtypeCounts, seasonNames, quarterStartMonth, timelineContributors, recordingCoverage,
  parseRoute,
  validateCatalog,
  videoUrl, recordingDate, sortRecordings, compareSegmentStart, programNames, recordingKinds, recordingView, recordingEntries,
  categories, subjectCategory, isIndexedSegment, paginate, screeningSubjectIds,
  indexWorkRelations, clipSeriesRepresentative,
} from "./domain.mjs";
import { createAnalytics } from "./analytics.mjs";
import { aboutMarkup } from "./about.mjs";
import { isLocalCover } from "./assets.mjs";
import { startBackgroundRotation } from "./background.mjs";
import { startMascot } from "./mascot.mjs";
async function startArtwork() {
  // Give the first row priority, without waiting indefinitely on a slow cover.
  const covers = [...document.querySelectorAll("main .cover img")].slice(0, 4);
  await Promise.race([
    Promise.allSettled(covers.map(image => image.decode())),
    new Promise(resolve => setTimeout(resolve, 1500)),
  ]);
  startMascot(document.querySelector(".site-mascot"));
  startBackgroundRotation(document.querySelector(".site-background"));
}
const main = document.querySelector("main");
const headerSearch = document.querySelector("#header-search");
const quickSearch = document.querySelector("#quick-search");
const backToTop = document.querySelector(".back-to-top");
new IntersectionObserver(([header]) => {
  backToTop.hidden = header.isIntersecting;
}).observe(document.querySelector(".header"));
backToTop.addEventListener("click", () => {
  main.focus({ preventScroll: true });
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  window.scrollTo({ top: 0, behavior: reduceMotion ? "instant" : "smooth" });
});
document.querySelector(".skip").addEventListener("click", (e) => {
  e.preventDefault();
  main.focus();
  main.scrollIntoView();
});
let data,
  relations,
  worksById,
  segmentsById,
  recordingsById,
  recordingPageNames,
  config,
  aboutCopy,
  summaryFiles,
  timelineOrder = "asc",
  searchTimer,
  relationsObserver,
  summaryObserver;
let preferDanmaku = false;
let catalogFacet, videoDateExpanded = false;
let previousSearchSuggestions = [];
try { preferDanmaku = localStorage.getItem("prefer-danmaku") === "true"; } catch {}
const catalogNavigationKey = "catalog-navigation-v1";
let catalogNavigation = { hash: "#/", y: 0 };
try {
  const saved = JSON.parse(sessionStorage.getItem(catalogNavigationKey));
  if (/^#\/(?:\?.*)?$/.test(saved?.hash) && Number.isFinite(saved.y) && saved.y >= 0) {
    catalogNavigation = saved;
  }
} catch { /* Navigation still works in memory when storage is unavailable. */ }
function rememberCatalog(hash, y) {
  catalogNavigation = { hash, y };
  try { sessionStorage.setItem(catalogNavigationKey, JSON.stringify(catalogNavigation)); } catch {}
  document.querySelector('[data-nav="anime"]').setAttribute("href", hash);
}
function backLink(fallback, label) {
  const previous = history.state?.previousRoute;
  return `<a class="back" href="${esc(previous || fallback)}">← ${previous ? "返回上一页" : esc(label)}</a>`;
}
function savePosition() {
  if (!history.state || history.state.scrollY === window.scrollY) return;
  history.replaceState({ ...history.state, scrollY: window.scrollY }, "");
}
document.addEventListener("click", (event) => {
  const link = event.target.closest("a[href]");
  if (!link) return;
  savePosition();
  if (parseRoute(location.hash).page === "home") {
    rememberCatalog(location.hash || "#/", window.scrollY);
  }
  if (link.matches(".back") && history.state?.previousRoute && event.button === 0 &&
      !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
    event.preventDefault();
    history.back();
  }
}, true);
window.addEventListener("scrollend", savePosition);
window.addEventListener("pagehide", () => {
  savePosition();
  if (parseRoute(location.hash).page === "home") rememberCatalog(location.hash || "#/", window.scrollY);
});
if ("scrollRestoration" in history) history.scrollRestoration = "manual";
const subject = (id) => data.subjects.find((s) => s.id === id);
const video = (bvid) => data.videos.find((v) => v.bvid === bvid);
const external = (href, label, cls = "") =>
  `<a class="${cls}" href="${esc(href)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
const pill = (label, cls = "") =>
  `<span class="pill ${cls}">${esc(label)}</span>`;
const formatDate = (d) => d?.replaceAll("-", ".") || "日期待核实";
const formatSummary = (value) =>
  esc(value.split("[简介原文]")[0].trimEnd()).replace(/(?:\r\n|\r|\n)+/g, "<br>");
const shortDate = (d) => d ? formatDate(d).slice(2) : "日期待核实";
const dateOf = (v) => recordingDate(v);
const shortTitle = (title) => title.replace(/^【[^】]*】\s*/, "");
function cover(s, cls = "", eager = false, sizes = "(max-width: 640px) 46vw, (max-width: 1024px) 30vw, 280px") {
  const variants = (s.image_variants || []).filter(v => isLocalCover(v.image));
  const url = variants[0]?.image || (isLocalCover(s.image) ? s.image : "");
  return `<div class="cover ${cls}" style="--cover-color:${esc(s.color || "#d6d0ec")}"><span class="cover-fallback" aria-hidden="true">${esc(s.name.slice(0, 2))}</span>${url ? `<img src="${esc(url)}" ${variants.length ? `srcset="${variants.map(v => `${esc(v.image)} ${v.width}w`).join(", ")}" sizes="${sizes}" width="${variants[0].width}" height="${variants[0].height}"` : ""} alt="${esc(s.name)}封面" loading="${eager ? "eager" : "lazy"}" decoding="async">` : ""}</div>`;
}
function releaseLabel(s) {
  if (s.air_date?.length >= 7) return `${s.air_date.slice(0, 4)} 年 ${Number(s.air_date.slice(5, 7))} 月`;
  const year = s.air_date || (s.quarter !== "999999" && s.quarter?.slice(0, 4));
  return year ? `${year} 年` : s.upcoming ? "未定档" : "日期待核实";
}
function bindQuickSearch() {
  const form = quickSearch.querySelector("form");
  const input = form.querySelector("input");
  const results = quickSearch.querySelector(".quick-results");
  const status = quickSearch.querySelector(".quick-status");
  const all = quickSearch.querySelector(".quick-all");
  let timer;
  const resultUrl = query => `#/?${new URLSearchParams({q: query, quick: "all"})}`;

  function update() {
    const query = input.value.trim();
    const subjects = query ? findSubjects(data, query, "all", "count") : [];
    // The catalog groups clips for matching works under their work cards.
    const clips = findSegments(data, query, null, new Set(subjects.map(s => s.id)));
    const group = (title, rows) => rows.length
      ? `<section><h2>${title}</h2>${rows.join("")}</section>` : "";
    const subjectRows = subjects.slice(0, 3).map(s =>
      `<a class="quick-hit" href="#/anime/${s.id}">${cover(s, "quick-cover", true, "34px")}<span><strong>${esc(s.name)}</strong><small>${esc(releaseLabel(s))}</small></span></a>`);
    const clipRows = clips.slice(0, 3).map(e => {
      const target = preferredPlaybackTarget(e, preferDanmaku);
      const url = videoUrl(e.playback_bvid || e.bvid, target.p, target.seconds);
      return `<a class="quick-hit clip-link" data-clip-id="${esc(e.id)}" href="${esc(url)}" target="_blank" rel="noopener noreferrer"><span><strong>${esc(e.text)}</strong><small>${esc(formatDate(dateOf(video(e.bvid))))} · ${esc(segmentTimeRange(e).start)}</small></span></a>`;
    });
    results.innerHTML = group("作品", subjectRows) + group("切片", clipRows);
    status.textContent = query && !subjects.length && !clips.length ? "没有匹配的作品或切片，试试其他关键词。" : "";
    all.hidden = !subjects.length && !clips.length;
    if (!all.hidden) all.href = resultUrl(query);
    else all.removeAttribute("href");
  }
  function open() {
    if (quickSearch.open) return;
    const rect = headerSearch.getBoundingClientRect();
    quickSearch.style.setProperty("--search-top", `${Math.max(12, rect.bottom + 8)}px`);
    quickSearch.style.setProperty("--search-left", `${rect.left}px`);
    quickSearch.showModal();
    input.focus({preventScroll: true});
  }
  headerSearch.addEventListener("click", open);
  form.querySelector("button").addEventListener("click", () => quickSearch.close());
  quickSearch.addEventListener("keydown", event => {
    if (event.key === "Escape" && !event.isComposing && event.keyCode !== 229) {
      event.preventDefault();
      quickSearch.close();
    }
  });
  quickSearch.addEventListener("close", () => {
    clearTimeout(timer);
    input.value = "";
    update();
  });
  quickSearch.addEventListener("click", event => {
    if (event.target === quickSearch) {
      const rect = quickSearch.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) quickSearch.close();
    } else if (event.target.closest('a[href^="#"]')) quickSearch.close();
  });
  function schedule(event) {
    clearTimeout(timer);
    if (!event.isComposing) timer = setTimeout(update, 150);
  }
  input.addEventListener("input", schedule);
  input.addEventListener("compositionend", schedule);
  form.addEventListener("submit", event => {
    event.preventDefault();
    const query = input.value.trim();
    if (!query) return;
    savePosition();
    quickSearch.close();
    location.hash = resultUrl(query);
  });
  document.addEventListener("keydown", event => {
    if (event.key !== "/" || event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey ||
        document.activeElement.isContentEditable || document.activeElement.matches("input, select, textarea")) return;
    event.preventDefault();
    if (headerSearch.hidden) document.querySelector("#search")?.focus();
    else open();
  });
}
function card(s, i) {
  const counts = s.recent
    ? `<span>近 90 天 · <b>${s.recent.mentionCount}</b> 期</span>`
    : `<span><b>${s.mentionCount}</b><span class="count-unit">期</span>录播</span><span><b>${s.segments.length}</b><span class="count-unit">个</span>切片</span>`;
  return `<a class="anime-card" href="#/anime/${s.id}">${cover(s, "", i < 4)}<div class="card-top"><span>${esc(releaseLabel(s))} · ${esc(categories[subjectCategory(s)])}</span></div><h3>${esc(s.name)}</h3>
    <div class="card-bottom"><span class="card-counts">${counts}</span><span class="card-date"><span class="date-prefix">最近 </span>${shortDate(s.recent?.latest || s.latest)}</span></div></a>`;
}
function facetChoice(parent, child, label, active, count) {
  return `<button type="button" class="facet-${child === "all" ? "parent" : "child"}" data-parent="${esc(parent)}" data-child="${esc(child)}" aria-pressed="${active}">${esc(label)}${count === undefined ? "" : ` <small>${count}</small>`}</button>`;
}
function dateFacetLabel(year, season) {
  if (year === "all") return "全部年份";
  if (year === "undated") return "无推出日期";
  return `${year} 年${season === "all" ? "" : " " + seasonNames[season]}`;
}
function dateFacetRows(years, seasonsByYear, year, season) {
  return years.map(value => {
    const label = dateFacetLabel(value, "all");
    const choices = seasonsByYear.get(value).map(start =>
      facetChoice(value, start, seasonNames[start], value === year && start === season));
    return `<div class="facet-row" role="group" aria-label="${esc(label)}">${facetChoice(value, "all", label, value === year && season === "all")}<div class="facet-children">${choices.join("")}</div></div>`;
  }).join("");
}
function renderFacetChoices(panel, html) {
  const focused = panel.contains(document.activeElement) ? document.activeElement.dataset : null;
  panel.innerHTML = html;
  if (focused?.parent) {
    panel.querySelector(`[data-parent="${CSS.escape(focused.parent)}"][data-child="${CSS.escape(focused.child)}"]`)?.focus({preventScroll:true});
  }
}
function renderPagination(pager, {page, pages}, heading, changePage) {
  if (pages <= 1) {
    pager.replaceChildren();
    return;
  }
  const button = (label, target) =>
    `<button type="button" data-page="${target}" ${target === page ? "disabled" : ""}>${label}</button>`;
  pager.innerHTML = `<div class="page-buttons">
    ${button("首页", 1)}${button("上一页", Math.max(1, page - 1))}
    <span aria-live="polite">第 ${page} / ${pages} 页</span>
    ${button("下一页", Math.min(pages, page + 1))}${button("末页", pages)}
  </div><form class="page-jump">
    <input name="page" type="number" inputmode="numeric" min="1" max="${pages}" required aria-label="跳转页码" placeholder="页码">
    <button type="submit">跳转</button>
  </form>`;
  function go(target) {
    changePage(target);
    heading.tabIndex = -1;
    heading.focus({preventScroll: true});
    heading.scrollIntoView({block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth"});
  }
  pager.querySelector(".page-buttons").addEventListener("click", event => {
    const target = event.target.closest("[data-page]");
    if (target) go(Number(target.dataset.page));
  });
  pager.querySelector("form").addEventListener("submit", event => {
    event.preventDefault();
    go(event.currentTarget.elements.page.valueAsNumber);
  });
}
function homeSearchSuggestions(allSubjects, recentSubjects) {
  const topNames = [...new Set(allSubjects.slice(0, 10).map(s => s.name))];
  const recentNames = [...new Set(recentSubjects.slice(0, 5).map(s => s.name))];
  const choices = (recentNames.length ? recentNames : [null]).flatMap(recent => {
    const others = topNames.filter(name => name !== recent);
    const pairs = others.length < 2 ? [others] : others.flatMap((first, i) =>
      others.slice(i + 1).map(second => [first, second]));
    return pairs.map(pair => recent === null ? pair : [...pair, recent]);
  });
  const fresh = choices.filter(names => names.length !== previousSearchSuggestions.length ||
    names.some(name => !previousSearchSuggestions.includes(name)));
  const pool = fresh.length ? fresh : choices;
  previousSearchSuggestions = pool[Math.floor(Math.random() * pool.length)];
  return previousSearchSuggestions;
}
function home() {
  const params = parseRoute(location.hash).params;
  const q = params.get("q") || "";
  const presenters = ["大鼻子叔叔", "诶嘿酱", "泛哥哥"];
  const presenter = presenters[Math.floor(Math.random() * presenters.length)];
  const availableSubjects = findHomeSubjects(data, {quickFilter: "all"});
  const suggestions = homeSearchSuggestions(availableSubjects, findHomeSubjects(data, {quickFilter: "recent"}));
  const availableCategories = new Set(availableSubjects.map(subjectCategory));
  let quickFilter = params.get("quick") || (q ? "all" : "recent");
  if (quickFilter === "current") quickFilter = "recent";
  if (!["all", "recent", "time-machine", "satellite"].includes(quickFilter)) quickFilter = "recent";
  const coverage = recordingCoverage(recordingsById.values());
  let pageNumber = params.get("page") || 1;
  main.innerHTML = `
    <section class="club-lounge">
      <div class="lounge-search">
        <h1>想听<span>${presenter}</span><span>聊什么？</span></h1>
        <form class="search" id="search-form" role="search">
          <i class="search-glass" aria-hidden="true"></i>
          <input id="search" type="search" aria-label="搜索作品或切片" placeholder="搜索作品或切片" value="${esc(q)}" autocomplete="off">
        </form>
        <div class="suggestions"><span>试试搜索</span>
          ${suggestions.map(name => `<button type="button" data-query="${esc(name)}">${esc(name)}</button>`).join("")}
        </div>
      </div>
      <aside class="collection-shelf" aria-label="部室收录">
        <dl class="shelf-counts">
          <div class="shelf-work"><dt><i class="media-icon disc-icon" aria-hidden="true"></i>部作品</dt><dd>${availableSubjects.length}</dd></div>
          <div class="shelf-recording"><dt><i class="media-icon tape-icon" aria-hidden="true"></i>期录播</dt><dd>${recordingsById.size}</dd></div>
          <div class="shelf-clip"><dt><i class="media-icon film-icon" aria-hidden="true"></i>个切片</dt><dd>${data.segments.filter(e => isIndexedSegment(e) && e.subject_ids.length).length}</dd></div>
        </dl>
        <p class="shelf-dates">收录日期　${formatDate(coverage.from)} — ${formatDate(coverage.to)}</p>
      </aside>
    </section>
    <section class="catalog-section" aria-label="作品栏目"><div class="section-head"><div class="catalog-heading"><div class="quick-filters" id="catalog-tabs" aria-label="作品栏目"><button type="button" data-quick-filter="recent">近期热聊</button><button type="button" data-quick-filter="time-machine">时光机</button><button type="button" data-quick-filter="satellite">新作卫星</button><button type="button" data-quick-filter="all">所有作品</button><span id="result-count" class="result-count" role="status"></span></div></div><div class="catalog-controls" aria-label="作品筛选">
      <div class="facet-control"><button type="button" class="facet-toggle" id="type-toggle" aria-controls="type-options"></button><button type="button" class="facet-clear" id="clear-type" aria-label="清除类型筛选" hidden>×</button></div>
      <div class="facet-control"><button type="button" class="facet-toggle" id="date-toggle" aria-controls="date-options"></button><button type="button" class="facet-clear" id="clear-date" aria-label="清除日期筛选" hidden>×</button></div>
    </div></div>
    <div class="facet-panel" id="type-options" role="group" aria-label="作品类型"></div>
    <div class="facet-panel date-panel" id="date-options" role="group" aria-label="年份和季度" hidden></div>
    <div id="anime-grid" class="anime-grid"></div></section><section id="segment-results" class="search-segments" hidden aria-label="匹配的切片"></section>`;
  const categoryParam = params.get("category");
  let category = ["manga", "novel"].includes(categoryParam) ? "book" : categoryParam;
  if (!availableCategories.has(category)) category = "all";
  let subtype = params.get("subtype"), year = params.get("year");
  let selectedSeason = params.get("season") || quarterStartMonth(params.get("month"));
  let legacyQuarter = !year && /^(?:\d{4}(?:01|04|07|10)|999999)$/.test(params.get("quarter"))
    ? params.get("quarter") : null;
  const typePanel = document.querySelector("#type-options");
  const catalog = main.querySelector(".catalog-section");
  const clips = main.querySelector("#segment-results");
  const datePanel = document.querySelector("#date-options");
  const typeToggle = document.querySelector("#type-toggle");
  const dateToggle = document.querySelector("#date-toggle");
  function showPanel(id) {
    catalogFacet = id;
    for (const [element, toggle] of [[typePanel, typeToggle], [datePanel, dateToggle]]) {
      element.hidden = element.id !== id;
      toggle.setAttribute("aria-expanded", String(!element.hidden));
    }
  }
  showPanel(catalogFacet ?? null);
  for (const [panel, toggle] of [[typePanel, typeToggle], [datePanel, dateToggle]]) {
    toggle.addEventListener("click", () => showPanel(panel.hidden ? panel.id : null));
    panel.addEventListener("keydown", event => {
      if (event.key === "Escape") { showPanel(null); toggle.focus(); }
    });
  }
  document.querySelector("#anime-grid").insertAdjacentHTML("afterend", '<nav class="pagination" id="pagination" aria-label="作品分页"></nav>');
  const resultCount = main.querySelector("#result-count");
  const update = (resetPage = true) => {
    clearTimeout(searchTimer);
    if (resetPage) pageNumber = 1;
    const query = document.querySelector("#search").value;
    const candidates = findHomeSubjects(data, {quickFilter, timeMachine: config.time_machine});
    const filters = catalogFilters(candidates, {category, subtype, year, season: selectedSeason}, availableSubjects);
    ({subtype, year, season: selectedSeason} = filters);
    const groups = [];
    for (const [key, name] of Object.entries(categories)) {
      if (key === "unknown" || !availableCategories.has(key)) continue;
      const works = candidates.filter(s => subjectCategory(s) === key);
      if (!works.length) continue;
      const children = subtypeCounts(works).map(([label, count]) =>
        facetChoice(key, label, label, category === key && subtype === label, count));
      groups.push(`<div class="facet-row" role="group" aria-label="${esc(name)}">${facetChoice(key, "all", name, category === key && subtype === "all")}<div class="facet-children">${children.join("")}</div></div>`);
    }
    typeToggle.textContent = category === "all" ? "全部类型" : [categories[category], subtype !== "all" && subtype].filter(Boolean).join(" · ");
    document.querySelector("#clear-type").hidden = category === "all";
    renderFacetChoices(typePanel, groups.join(""));
    if (legacyQuarter) {
      dateToggle.textContent = legacyQuarter === "999999" ? "无推出日期" : `${legacyQuarter.slice(0, 4)} 年 ${seasonNames[legacyQuarter.slice(4)]}`;
    } else {
      dateToggle.textContent = dateFacetLabel(year, selectedSeason);
    }
    document.querySelector("#clear-date").hidden = year === "all" && !legacyQuarter;
    renderFacetChoices(datePanel, dateFacetRows(filters.years, filters.seasonsByYear, legacyQuarter ? null : year, selectedSeason));
    let scoped = filters.subjects;
    if (legacyQuarter) {
      const ids = new Set(findHomeSubjects(data, {
        category, quickFilter, quarter: legacyQuarter, timeMachine: config.time_machine,
      }).map(s => s.id));
      scoped = scoped.filter(s => ids.has(s.id));
    }
    const matchingIds = query.trim() ? new Set(findSubjects(data, query).map(s => s.id)) : null;
    const results = matchingIds ? scoped.filter(s => matchingIds.has(s.id)) : scoped;
    document.querySelectorAll("[data-quick-filter]").forEach((button) => {
      const selected = button.dataset.quickFilter === quickFilter;
      button.classList.toggle("active", selected);
      button.setAttribute("aria-pressed", String(selected));
    });
    resultCount.textContent = `${results.length} 部`;
    const paged = paginate(results, pageNumber);
    pageNumber = paged.page;
    const urlParams = new URLSearchParams();
    for (const [key, value] of Object.entries({ q: document.querySelector("#search").value,
      category, subtype, year, season: selectedSeason, quarter: legacyQuarter, quick: quickFilter })) {
      if (value && (key === "quick" || value !== "all")) urlParams.set(key, value);
    }
    if (pageNumber > 1) urlParams.set("page", pageNumber);
    history.replaceState(history.state, "", `#/${urlParams.size ? "?" + urlParams : ""}`);
    rememberCatalog(location.hash, catalogNavigation.hash === location.hash ? catalogNavigation.y : 0);
    document.querySelector("#anime-grid").innerHTML = results.length
      ? paged.items.map(card).join("")
      : `<div class="empty"><span aria-hidden="true">⌕</span>${matchingIds
          ? "<h3>还没有找到这部作品</h3><p>试试正式名称或别名，也可以去整期时间轴看看。</p>"
          : "<h3>当前筛选下没有作品</h3>"}<button id="reset-search">清空筛选</button></div>`;
    const matches = findSegments(data, query, new Set(scoped.map(s => s.id)), new Set(results.map(s => s.id)));
    clips.hidden = !query.trim();
    if (!results.length && matches.length) {
      if (catalog.previousElementSibling !== clips) catalog.before(clips);
    } else if (catalog.nextElementSibling !== clips) {
      catalog.after(clips);
    }
    clips.innerHTML = `<div class="section-head"><h2>切片</h2><span>${matches.length} 个结果</span></div><div class="timeline">${matches.map(e => segment(e)).join("") || '<p class="search-no-clips">没有匹配的切片。</p>'}</div>`;
    renderPagination(main.querySelector("#pagination"), paged, main.querySelector("#catalog-tabs"), target => {
      pageNumber = target;
      update(false);
    });
    document.querySelector("#reset-search")?.addEventListener("click", () => {
      document.querySelector("#search").value = "";
      category = "all";
      subtype = year = selectedSeason = "all";
      legacyQuarter = null;
      update();
    });
  };
  document.querySelector("#search").addEventListener("input", (event) => {
    clearTimeout(searchTimer);
    if (!event.isComposing) searchTimer = setTimeout(update, 180);
  });
  document.querySelector("#search").addEventListener("compositionend", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(update, 180);
  });
  typePanel.addEventListener("click", event => {
    const button = event.target.closest("button[data-parent]");
    if (!button) return;
    const selected = button.getAttribute("aria-pressed") === "true";
    category = selected ? "all" : button.dataset.parent;
    subtype = selected ? "all" : button.dataset.child;
    update();
  });
  datePanel.addEventListener("click", event => {
    const button = event.target.closest("button[data-parent]");
    if (!button) return;
    const selected = button.getAttribute("aria-pressed") === "true";
    year = selected ? "all" : button.dataset.parent;
    selectedSeason = selected ? "all" : button.dataset.child;
    legacyQuarter = null;
    update();
  });
  document.querySelector("#clear-type").addEventListener("click", () => {
    category = subtype = "all";
    update();
    typeToggle.focus();
  });
  document.querySelector("#clear-date").addEventListener("click", () => {
    year = selectedSeason = "all";
    legacyQuarter = null;
    update();
    dateToggle.focus();
  });
  document.querySelectorAll("[data-quick-filter]").forEach((button) =>
    button.addEventListener("click", () => {
      const target = button.dataset.quickFilter;
      if (quickFilter === target) return;
      quickFilter = target;
      update();
    }),
  );
  document.querySelector("#search-form").addEventListener("submit", (e) => {
    e.preventDefault();
    update();
    main
      .querySelector("#catalog-tabs, #segment-results:not([hidden])")
      .scrollIntoView({ behavior: "smooth" });
  });
  document.querySelectorAll("[data-query]").forEach((b) =>
    b.addEventListener("click", () => {
      document.querySelector("#search").value = b.dataset.query;
      quickFilter = category = subtype = year = selectedSeason = "all";
      legacyQuarter = null;
      document.querySelector("#search-form").requestSubmit();
    }),
  );
  update(false);
}
function seriesLink(id, name, suffix) {
  return `<a class="series-work" href="#/series/${id}">${esc(name)}</a><span class="series-suffix">${esc(suffix)}</span>`;
}
function segment(e, { contextSubject, recording = false } = {}) {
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
  const workLink = s => `<a href="#/anime/${s.id}">${esc(s.name)}</a>`;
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
function danmakuControl() {
  return `<label class="danmaku-control"><input type="checkbox" role="switch" id="prefer-danmaku" ${preferDanmaku ? "checked" : ""}>优先弹幕版</label>`;
}
main.addEventListener("change", event => {
  if (event.target.id !== "prefer-danmaku") return;
  preferDanmaku = event.target.checked;
  try { localStorage.setItem("prefer-danmaku", String(preferDanmaku)); } catch {}
  for (const link of main.querySelectorAll(".clip-link")) {
    const entry = segmentsById.get(link.closest(".segment").id);
    const target = preferredPlaybackTarget(entry, preferDanmaku);
    link.href = videoUrl(entry.playback_bvid || entry.bvid, target.p, target.seconds);
  }
});
function timelineOrderControl() {
  return `<button class="timeline-order" id="timeline-order" type="button" aria-label="时间排序：${timelineOrder === "desc" ? "最新在前，点击切换为最早在前" : "最早在前，点击切换为最新在前"}"><span aria-hidden="true">${timelineOrder === "desc" ? "↓" : "↑"}</span> ${timelineOrder === "desc" ? "最新在前" : "最早在前"}</button>`;
}
function bindTimelineControls(render) {
  document.querySelector("#timeline-order")?.addEventListener("click", () => {
    timelineOrder = timelineOrder === "desc" ? "asc" : "desc";
    const y = scrollY;
    render();
    document.querySelector("#timeline-order")?.focus({ preventScroll: true });
    window.scrollTo(0, y);
  });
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
function relatedWorks(id) {
  return [...relations.get(id)].map(target => worksById.get(target));
}
function relationsPanel(s) {
  const members = relatedWorks(s.id);
  if (!members.length) return "";
  const links = members.map(target => {
    const detail = [target.air_date?.slice(0, 4), target.platform].filter(Boolean).join(" · ");
    return `<a class="relation-item" href="#/anime/${target.id}" title="${esc(target.name)}">
      <div aria-hidden="true">${cover(target, "relation-cover", false, "44px")}</div>
      <div class="relation-copy"><strong>${esc(target.name)}</strong>${detail ? `<small>${esc(detail)}</small>` : ""}</div></a>`;
  }).join("");
  return `<nav class="subject-relations" aria-labelledby="relations-title">
    <div class="relations-heading"><h2 id="relations-title">关联作品</h2><span>${members.length} 部</span>
      <a class="relations-more" href="#/series/${s.id}" hidden>查看全部 <span aria-hidden="true">→</span></a></div>
    <div class="relations-row">${links}</div></nav>`;
}
function bindRelations() {
  relationsObserver?.disconnect();
  const row = main.querySelector(".relations-row");
  if (!row) return;
  const more = main.querySelector(".relations-more");
  const fit = () => {
    const columns = getComputedStyle(row).gridTemplateColumns.split(" ").length;
    Array.from(row.children).forEach((item, index) => { item.hidden = index >= columns; });
    more.hidden = row.children.length <= columns;
  };
  fit();
  relationsObserver = new ResizeObserver(fit);
  relationsObserver.observe(row);
}
function seriesPage(id) {
  const s = worksById.get(Number(id));
  if (!s) return notFound();
  const members = [s, ...relatedWorks(s.id)];
  const cards = members.map(card).join("");
  main.innerHTML = `<div class="page-wrap">${backLink(`#/anime/${s.id}`, s.name)}
    <div class="page-title"><h1>《${esc(s.name)}》的关联作品</h1><p>${members.length} 部（含本作） · ${external(`https://bgm.tv/subject/${s.id}/relations/graph`, "Bangumi 关联图 ↗", "text-link")}</p></div>
    <div class="anime-grid">${cards}</div></div>`;
}
function animePage(id) {
  const s = worksById.get(Number(id));
  if (!s) return notFound();
  const segments = [...s.segments].sort((a, b) => {
    const byDate = dateOf(video(a.bvid)).localeCompare(dateOf(video(b.bvid)));
    return (timelineOrder === "asc" ? byDate : -byDate) ||
      a.bvid.localeCompare(b.bvid) ||
      compareSegmentStart(a, b);
  });
  const collections = (s.collection_bvids || []).map((bvid, i, all) =>
    external(`https://www.bilibili.com/video/${bvid}`, all.length > 1 ? `合集视频 ${i + 1}` : "合集视频", "play primary")
  ).join("");
  main.innerHTML = `<div class="page-wrap">${backLink(catalogNavigation.hash, "聊动画")}<section class="subject-hero">${cover(s, "detail-cover", false, "(max-width: 700px) 104px, (max-width: 1000px) 226px, 272px")}<div class="subject-info"><h1>${esc(s.name)}</h1><p class="original">${esc(s.original_name)}</p><div class="subject-meta">${pill(releaseLabel(s))}${pill(categories[subjectCategory(s)])}${external(`https://bgm.tv/subject/${s.id}`, "在 Bangumi 查看")}<span class="bangumi-rating" id="bangumi-rating" aria-live="polite" hidden></span></div>
    <div class="subject-summary"><p class="summary" id="subject-summary-text" aria-live="polite"></p><button class="summary-toggle" type="button" aria-expanded="false" aria-controls="subject-summary-text" hidden>展开</button></div>
    <div class="subject-numbers">
      <div class="subject-stats"><span><strong>${s.mentionCount}</strong> 期录播</span><span><strong>${segments.length}</strong> 个切片</span><span>${durationStat(segments)}</span></div>
      <div class="subject-actions"><div class="timeline-controls">${danmakuControl()}${timelineOrderControl()}</div>${collections ? `<div class="collection-links">${collections}</div>` : ""}</div>
    </div></div></section>${relationsPanel(s)}<section class="timeline" aria-label="相关片段">${segments.map((e) => segment(e, { contextSubject: s })).join("")}</section></div>`;
  bindRelations();
  bindTimelineControls(() => animePage(id));
  showSummary(s.id);
  const ratingTarget = document.querySelector("#bangumi-rating");
  const score = Number(s.rating?.score);
  if (Number.isFinite(score) && score > 0) {
    ratingTarget.hidden = false;
    ratingTarget.title = `Bangumi 评分 · 更新于 ${s.rating_fetched_at.slice(0, 10)}`;
    ratingTarget.innerHTML = `<span class="rating-value"><strong>${score.toFixed(1)}</strong><small>/10</small></span>`;
  } else {
    ratingTarget.remove();
  }
}
async function fetchData(url) {
  const response = await fetch(url, {cache: "force-cache"});
  if (!response.ok) throw new Error("数据文件未能加载");
  return response.json();
}
const summaries = new Map();
async function showSummary(id) {
  const text = document.querySelector("#subject-summary-text");
  const file = summaryFiles[id];
  if (!file) {
    text.textContent = "暂无作品简介。";
    return;
  }
  text.textContent = "正在加载简介…";
  if (!summaries.has(id)) {
    const request = fetchData(new URL(file, import.meta.url)).then(summary => {
      if (typeof summary !== "string") throw new Error("简介格式错误");
      return summary;
    }).catch(error => {
      summaries.delete(id);
      throw error;
    });
    summaries.set(id, request);
  }
  let summary;
  try {
    summary = await summaries.get(id);
  } catch {
    if (!text.isConnected) return;
    text.innerHTML = '简介暂时无法加载。<button type="button" class="text-link">重试</button>';
    text.querySelector("button").onclick = () => showSummary(id);
    return;
  }
  // A route change or timeline reordering may have replaced this panel.
  if (!text.isConnected) return;
  text.innerHTML = formatSummary(summary);
  bindSummary();
}
function bindSummary() {
  summaryObserver?.disconnect();
  const block = document.querySelector(".subject-summary");
  const text = block.querySelector(".summary");
  const button = block.querySelector("button");
  const info = document.querySelector(".subject-info");
  const image = document.querySelector(".detail-cover");
  let expanded = false;
  const measure = () => {
    const lineHeight = parseFloat(getComputedStyle(text).lineHeight);
    const available = image.clientHeight - (text.getBoundingClientRect().top - info.getBoundingClientRect().top)
      - document.querySelector(".subject-numbers").clientHeight - 8;
    const lines = matchMedia("(max-width: 700px)").matches ? 5 : Math.max(3, Math.floor(available / lineHeight));
    const previewHeight = lines * lineHeight;
    text.style.setProperty("--summary-preview-height", `${previewHeight}px`);
    const overflows = text.scrollHeight > previewHeight + 1;
    button.hidden = !overflows;
    block.classList.toggle("is-expanded", expanded);
    button.setAttribute("aria-expanded", String(expanded));
    button.textContent = expanded ? "收起" : "展开";
  };
  button.addEventListener("click", () => { expanded = !expanded; measure(); });
  summaryObserver = new ResizeObserver(measure);
  summaryObserver.observe(image);
  summaryObserver.observe(info.closest(".subject-hero"));
  measure();
}
function recordingPath(v, screeningOnly = false) {
  return `#/video/${v.bvid}${screeningOnly ? "?type=screening" : ""}`;
}

function videosPage() {
  const recordings = sortRecordings(recordingsById.values());
  const quartersByVideo = new Map(recordings.map(v => {
    const date = dateOf(v);
    const start = quarterStartMonth(date.slice(5, 7));
    return [v, start ? date.slice(0, 4) + start : ""];
  }));
  const quarters = [...new Set(quartersByVideo.values())].filter(Boolean);
  const presenters = ["大鼻子叔叔", "诶嘿酱", "泛哥哥"];
  const presenter = presenters[Math.floor(Math.random() * presenters.length)];
  const params = parseRoute(location.hash).params;
  let selectedType = Object.hasOwn(recordingPageNames, params.get("type")) ? params.get("type") : "all";
  const quarterParam = params.get("quarter");
  const validQuarter = quarters.includes(quarterParam);
  const yearParam = params.get("year");
  const validYear = quarters.some(quarter => quarter.slice(0, 4) === yearParam);
  let selectedYear = validQuarter ? quarterParam.slice(0, 4) : validYear ? yearParam : "all";
  let selectedSeason = validQuarter ? quarterParam.slice(4) : "all";
  let pageNumber = params.get("page") || 1;
  const videoRow = (v) => {
    const type = recordingView(v, selectedType);
    const entries = data.segments.filter(e => e.bvid === v.bvid);
    const screening = type === "screening";
    const heading = `<h2><a class="recording-link" href="${recordingPath(v, selectedType === "screening")}">${esc(shortTitle(v.title))}</a></h2>`;
    const works = screening ? screeningSubjectIds(recordingEntries(v, entries, "screening")).map(subject) : [];
    let workLinks;
    if (v.screening_series && works.length) {
      const first = works.sort((a, b) =>
        (a.air_date || "9999").localeCompare(b.air_date || "9999")
      )[0];
      workLinks = seriesLink(first.id, v.screening_series, "系列放映会");
    } else {
      workLinks = works.map(s =>
        `<a class="screening-work" href="#/anime/${s.id}"><span class="screening-name">${esc(s.name)}</span></a><span class="screening-suffix">放映会</span>`
      ).join("、");
    }
    const details = screening
      ? `<div class="screening-heading">${heading}${workLinks ? `<p>${workLinks}</p>` : ""}</div>`
      : `${heading}<div class="recording-card-bottom">${entries.length} 个切片 · ${new Set(entries.flatMap(e => e.subject_ids)).size} 部相关作品</div>`;
    return `<article class="segment recording-card"><time class="recording-date" datetime="${dateOf(v)}">${shortDate(dateOf(v))}</time>${details}</article>`;
  };
  main.innerHTML = `<div class="page-wrap"><div class="page-title video-page-title"><div class="video-title-copy"><h1>想回顾<span class="host-name">${presenter}</span>哪期直播？</h1><div class="quick-filters video-type-filters" aria-label="录播分类"><button type="button" data-video-type="all">全部录播</button>${Object.entries(recordingPageNames).map(([kind,name]) => `<button type="button" data-video-type="${kind}">${esc(name)}</button>`).join("")}<span id="video-result-count" class="result-count" role="status"></span></div></div><div class="facet-control"><button type="button" class="facet-toggle" id="video-quarter" aria-controls="video-quarters" aria-expanded="false"></button><button type="button" class="facet-clear" id="clear-video-date" aria-label="清除录播日期筛选" hidden>×</button></div></div>
    <div class="facet-panel date-panel" id="video-quarters" role="group" aria-label="录播年份和季度" hidden></div>
    <div class="timeline recording-grid" id="video-list"></div><nav class="pagination" id="pagination" aria-label="录播分页"></nav></div>`;
  const typeButtons = main.querySelectorAll("[data-video-type]");
  const resultCount = main.querySelector("#video-result-count");
  const quarterToggle = main.querySelector("#video-quarter");
  const quarterPanel = main.querySelector("#video-quarters");
  const clearDate = main.querySelector("#clear-video-date");
  function showQuarters(open) {
    videoDateExpanded = open;
    quarterPanel.hidden = !open;
    quarterToggle.setAttribute("aria-expanded", String(open));
  }
  showQuarters(videoDateExpanded);
  quarterToggle.addEventListener("click", () => showQuarters(quarterPanel.hidden));
  quarterPanel.addEventListener("keydown", event => {
    if (event.key === "Escape") {
      showQuarters(false);
      quarterToggle.focus();
    }
  });
  const render = () => {
    const datePrefix = selectedYear === "all" ? "" : selectedYear + (selectedSeason === "all" ? "" : selectedSeason);
    const typed = selectedType === "all" ? recordings : recordings.filter(v => recordingKinds(v).includes(selectedType));
    const matches = typed.filter(v => quartersByVideo.get(v).startsWith(datePrefix));
    resultCount.textContent = `${matches.length} 期`;
    const paged = paginate(matches, pageNumber, 48);
    pageNumber = paged.page;
    const filters = new URLSearchParams();
    if (selectedType !== "all") filters.set("type", selectedType);
    if (selectedSeason !== "all") filters.set("quarter", datePrefix);
    else if (selectedYear !== "all") filters.set("year", selectedYear);
    if (pageNumber > 1) filters.set("page", pageNumber);
    history.replaceState(history.state, "", `#/videos${filters.size ? "?" + filters : ""}`);
    main.querySelector("#video-list").innerHTML = paged.items.map(videoRow).join("") ||
      '<p class="search-no-clips">当前筛选下没有录播。</p>';
    renderPagination(main.querySelector("#pagination"), paged, main.querySelector(".video-page-title h1"), target => {
      pageNumber = target;
      render();
    });
    quarterToggle.textContent = dateFacetLabel(selectedYear, selectedSeason);
    clearDate.hidden = selectedYear === "all";
    const availableQuarters = [...new Set(typed.map(v => quartersByVideo.get(v)).filter(Boolean))].sort();
    const seasonsByYear = new Map();
    for (const quarter of availableQuarters) {
      const year = quarter.slice(0, 4);
      if (!seasonsByYear.has(year)) seasonsByYear.set(year, []);
      seasonsByYear.get(year).push(quarter.slice(4));
    }
    const years = [...seasonsByYear.keys()].reverse();
    renderFacetChoices(quarterPanel, dateFacetRows(years, seasonsByYear, selectedYear, selectedSeason));
    typeButtons.forEach((button) => {
      const selected = button.dataset.videoType === selectedType;
      button.classList.toggle("active", selected);
      button.setAttribute("aria-pressed", String(selected));
    });
  };
  quarterPanel.addEventListener("click", event => {
    const button = event.target.closest("button[data-parent]");
    if (!button) return;
    const selected = button.getAttribute("aria-pressed") === "true";
    selectedYear = selected ? "all" : button.dataset.parent;
    selectedSeason = selected ? "all" : button.dataset.child;
    pageNumber = 1;
    render();
  });
  clearDate.addEventListener("click", () => {
    selectedYear = selectedSeason = "all";
    pageNumber = 1;
    render();
    quarterToggle.focus();
  });
  typeButtons.forEach((button) =>
    button.addEventListener("click", () => {
      selectedType = selectedType === button.dataset.videoType ? "all" : button.dataset.videoType;
      pageNumber = 1;
      render();
    }),
  );
  render();
}
function videoPage(bvid) {
  const v = recordingsById.get(bvid);
  if (!v) return notFound();
  const entries = data.segments.filter((e) => e.bvid === bvid);
  const requestedType = parseRoute(location.hash).params.get("type");
  const type = requestedType === "screening" && recordingKinds(v).includes("screening") ? "screening" : "all";
  const clips = recordingEntries(v, entries, type).sort(compareSegmentStart);
  main.innerHTML = `<div class="page-wrap">${backLink(type === "screening" ? "#/videos?type=screening" : "#/videos", "补录播")}<div class="page-title"><div class="eyebrow video-posted-date">${shortDate(dateOf(v))}</div><h1>${esc(shortTitle(v.title))}</h1><div class="recording-controls">${external(`https://www.bilibili.com/video/${bvid}/`, "打开完整录播", "text-link")}${danmakuControl()}</div></div><div class="timeline">${clips.map(e => segment(e, { recording: true })).join("")}</div></div>`;
}
function aboutPage() {
  main.innerHTML = aboutMarkup(aboutCopy, timelineContributors(data));
}
function notFound() {
  main.innerHTML =
    '<div class="page-wrap empty"><h1>这份档案还不存在</h1><p>链接可能已变更，也可能暂未收录。</p><a href="#/">回到作品</a></div>';
}
function render() {
  clearTimeout(searchTimer);
  summaryObserver?.disconnect();
  relationsObserver?.disconnect();
  const r = parseRoute(location.hash);
  if (quickSearch.open) quickSearch.close();
  headerSearch.hidden = r.page === "home";
  document.querySelectorAll("[data-nav]").forEach((a) => {
    const selected =
      a.dataset.nav ===
      (["videos", "video"].includes(r.page)
        ? "videos"
        : r.page === "about"
          ? "about"
          : "anime");
    a.classList.toggle("active", selected);
    selected
      ? a.setAttribute("aria-current", "page")
      : a.removeAttribute("aria-current");
  });
  if (r.page === "home") home();
  else if (r.page === "anime") animePage(r.id);
  else if (r.page === "series") seriesPage(r.id);
  else if (r.page === "videos") videosPage();
  else if (r.page === "video") videoPage(r.id);
  else if (r.page === "about") aboutPage();
  else notFound();
  document.querySelector('[data-nav="anime"]').setAttribute("href", catalogNavigation.hash);
  document.title =
    (["anime", "series"].includes(r.page) && worksById.has(Number(r.id))
      ? worksById.get(Number(r.id)).name + (r.page === "series" ? " · 关联作品 · " : " · ")
      : "") + "诶嘿漫谈部";
}
try {
  const [catalog, metadata] = await Promise.all([
    fetchData(document.querySelector("#site-index").href),
    fetchData(document.querySelector("#site-metadata").href),
  ]);
  data = catalog;
  config = metadata.config;
  aboutCopy = metadata.about;
  summaryFiles = metadata.summaries;
  validateCatalog(data);
  const hiddenRecordingKinds = new Set(config.hidden_recording_kinds);
  recordingPageNames = Object.fromEntries(Object.entries(programNames).filter(([kind]) => !hiddenRecordingKinds.has(kind)));
  recordingsById = new Map(data.videos
    .filter(v => !recordingKinds(v).some(kind => hiddenRecordingKinds.has(kind)))
    .map(v => [v.bvid, v]));
  worksById = new Map(findSubjects(data).map(s => [s.id, s]));
  relations = indexWorkRelations(metadata.relations, worksById);
  segmentsById = new Map(data.segments.map(entry => [entry.id, entry]));
  const analytics = createAnalytics(config.analytics);
  const trackClip = event => {
    if (event.type === 'auxclick' && event.button !== 1) return;
    const link = event.target.closest('.clip-link');
    if (!link) return;
    const entry = segmentsById.get(link.dataset.clipId || link.closest('.segment')?.id);
    if (entry) analytics.clip(entry, preferredPlaybackTarget(entry, preferDanmaku));
  };
  document.addEventListener('click', trackClip);
  document.addEventListener('auxclick', trackClip);
  const navigate = (event) => {
    if (!Object.hasOwn(history.state || {}, "previousRoute")) {
      const previousRoute = event ? new URL(event.oldURL).hash || "#/" : null;
      const scrollY = (location.hash || "#/") === catalogNavigation.hash ? catalogNavigation.y : 0;
      history.replaceState({ ...history.state, previousRoute, scrollY }, "");
    }
    const y = history.state.scrollY;
    render();
    const route = parseRoute(location.hash);
    analytics.page(route.page === 'anime' && subject(Number(route.id)) ? Number(route.id) : null);
    main.focus({ preventScroll: true });
    requestAnimationFrame(() => window.scrollTo({ top: y, behavior: "instant" }));
  };
  navigate();
  void startArtwork();
  window.addEventListener("hashchange", navigate);
  bindQuickSearch();
  document.addEventListener(
    "error",
    (e) => {
      if (e.target instanceof HTMLImageElement) e.target.hidden = true;
    },
    true,
  );
} catch (error) {
  main.innerHTML = `<div class="page-wrap empty"><h1>档案暂时没有打开</h1><p>${esc(error.message)}</p><p>请刷新重试，或检查站点的数据文件是否部署完整。</p><button onclick="location.reload()">重新加载</button></div>`;
}
