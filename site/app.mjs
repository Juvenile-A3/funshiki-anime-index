import {
  escapeHtml as esc, segmentTimeRange, preferredPlaybackTarget, findSegments,
  findSubjects, findHomeSubjects, catalogFilters, subtypeCounts, seasonNames, quarterStartMonth,
  timelineContributors, validateCatalog, videoUrl, recordingDate as dateOf,
  recordingKinds, categories, subjectCategory, paginate,
} from "./domain.mjs";
import { createAnalytics } from "./analytics.mjs";
import { aboutMarkup } from "./about.mjs";
import { createPages, card, cover, external, formatDate, formatSummary, releaseLabel, backLink, missingMarkup, missingMeta, pagination } from "./pages.mjs";
import { readRoute, workPath, recordingPath, seriesPath, listUrl, VIDEO_PAGE_SIZE } from "./routes.mjs";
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
  pages,
  worksById,
  segmentsById,
  recordingsById,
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
const canonical = document.querySelector('link[rel="canonical"]');
const siteOrigin = new URL(canonical.href).origin;
const description = document.querySelector('meta[name="description"]');
const currentUrl = () => location.pathname + location.hash;
const catalogNavigationKey = "catalog-navigation-v2";
let catalogNavigation = { url: "/", y: 0 };
try {
  const saved = JSON.parse(sessionStorage.getItem(catalogNavigationKey));
  const candidate = new URL(saved?.url || "/", location.origin);
  if (saved && candidate.origin === location.origin && readRoute(candidate).page === "home" &&
      saved.url === candidate.pathname + candidate.hash && Number.isFinite(saved.y) && saved.y >= 0) {
    catalogNavigation = saved;
  }
} catch { /* Navigation still works in memory when storage is unavailable. */ }
function rememberCatalog(url, y) {
  catalogNavigation = { url, y };
  try { sessionStorage.setItem(catalogNavigationKey, JSON.stringify(catalogNavigation)); } catch {}
  document.querySelector('[data-nav="anime"]').setAttribute("href", url);
}

function setView(url, title) {
  if (currentUrl() !== url) history.replaceState(history.state, "", url);
  const meta = pages.metadata(location.pathname);
  document.title = title || meta.title;
  description.content = meta.description;
  canonical.href = siteOrigin + location.pathname;
  document.querySelector('meta[name="robots"]')?.remove();
}

function plainClick(event) {
  return event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey;
}
function savePosition() {
  if (!history.state || history.state.scrollY === window.scrollY) return;
  history.replaceState({ ...history.state, scrollY: window.scrollY }, "");
}
function followLink(event) {
  const link = event.target.closest("a[href]");
  if (!link || event.defaultPrevented || !plainClick(event) || link.target ||
      link.origin !== location.origin || link.classList.contains("skip") ||
      readRoute(link).page === "missing") return;
  event.preventDefault();
  if (link.matches(".back") && history.state?.previousRoute) {
    history.back();
    return;
  }
  visit(link.pathname + link.hash);
}
window.addEventListener("scrollend", savePosition);
window.addEventListener("pagehide", () => {
  savePosition();
  if (readRoute(location).page === "home") rememberCatalog(currentUrl(), window.scrollY);
});
if ("scrollRestoration" in history) history.scrollRestoration = "manual";
const video = (bvid) => data.videos.find((v) => v.bvid === bvid);
let visit;
function bindQuickSearch() {
  const form = quickSearch.querySelector("form");
  const input = form.querySelector("input");
  const results = quickSearch.querySelector(".quick-results");
  const status = quickSearch.querySelector(".quick-status");
  const all = quickSearch.querySelector(".quick-all");
  let timer;
  const resultUrl = query => `/#?${new URLSearchParams({q: query, quick: "all"})}`;

  function update() {
    const query = input.value.trim();
    const subjects = query ? findSubjects(data, query, "all", "count") : [];
    // The catalog groups clips for matching works under their work cards.
    const clips = findSegments(data, query, null, new Set(subjects.map(s => s.id)));
    const group = (title, rows) => rows.length
      ? `<section><h2>${title}</h2>${rows.join("")}</section>` : "";
    const subjectRows = subjects.slice(0, 3).map(s =>
      `<a class="quick-hit" href="${workPath(s.id)}">${cover(s, "quick-cover", true, "34px")}<span><strong>${esc(s.name)}</strong><small>${esc(releaseLabel(s))}</small></span></a>`);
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
    } else if (event.target.closest('a[href^="/"]')) quickSearch.close();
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
    visit(resultUrl(query));
  });
  document.addEventListener("keydown", event => {
    if (event.key !== "/" || event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey ||
        document.activeElement.isContentEditable || document.activeElement.matches("input, select, textarea")) return;
    event.preventDefault();
    if (headerSearch.hidden) document.querySelector("#search")?.focus();
    else open();
  });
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
function renderPagination(pager, paged, heading, urlFor, changePage) {
  const {page, pages} = paged;
  pager.innerHTML = pagination(paged, urlFor);
  if (pages <= 1) return;
  function go(target) {
    if (!Number.isInteger(target) || target < 1 || target > pages || target === page) return;
    savePosition();
    history.pushState({ previousRoute: currentUrl(), scrollY: 0 }, "", urlFor(target));
    changePage(target);
    heading.tabIndex = -1;
    heading.focus({preventScroll: true});
    heading.scrollIntoView({block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth"});
  }
  pager.querySelector(".page-buttons").addEventListener("click", event => {
    const target = event.target.closest("[data-page]");
    if (target && plainClick(event)) {
      event.preventDefault();
      go(Number(target.dataset.page));
    }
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
  const params = readRoute(location).params;
  const q = params.get("q") || "";
  const presenters = ["大鼻子叔叔", "诶嘿酱", "泛哥哥"];
  const presenter = presenters[Math.floor(Math.random() * presenters.length)];
  const availableSubjects = pages.allWorks;
  const suggestions = homeSearchSuggestions(availableSubjects, findHomeSubjects(data, {quickFilter: "recent"}));
  const availableCategories = new Set(availableSubjects.map(subjectCategory));
  let quickFilter = params.get("quick") || (q ? "all" : "recent");
  if (quickFilter === "current") quickFilter = "recent";
  if (!["all", "recent", "time-machine", "satellite"].includes(quickFilter)) quickFilter = "recent";
  let pageNumber = params.get("page") || 1;
  main.innerHTML = pages.catalogShell({presenter, suggestions, q});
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
      if (button.matches("a")) {
        if (selected) button.setAttribute("aria-current", "page");
        else button.removeAttribute("aria-current");
      } else button.setAttribute("aria-pressed", String(selected));
    });
    resultCount.textContent = `${results.length} 部`;
    const paged = paginate(results, pageNumber);
    pageNumber = paged.page;
    const urlParams = new URLSearchParams();
    for (const [key, value] of Object.entries({ q: document.querySelector("#search").value,
      category, subtype, year, season: selectedSeason, quarter: legacyQuarter, quick: quickFilter })) {
      if (value && (key === "quick" || key === "q" || value !== "all")) urlParams.set(key, value);
    }
    const urlFor = n => listUrl("anime", urlParams, n);
    setView(urlFor(pageNumber));
    rememberCatalog(currentUrl(), catalogNavigation.url === currentUrl() ? catalogNavigation.y : 0);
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
    clips.innerHTML = `<div class="section-head"><h2>切片</h2><span>${matches.length} 个结果</span></div><div class="timeline">${matches.map(e => pages.segment(e, {preferDanmaku})).join("") || '<p class="search-no-clips">没有匹配的切片。</p>'}</div>`;
    renderPagination(main.querySelector("#pagination"), paged, main.querySelector("#catalog-tabs"), urlFor, target => {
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
    button.addEventListener("click", event => {
      if (!plainClick(event)) return;
      event.preventDefault();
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
function bindTimelineControls(render) {
  document.querySelector("#timeline-order")?.addEventListener("click", () => {
    timelineOrder = timelineOrder === "desc" ? "asc" : "desc";
    const y = scrollY;
    render();
    document.querySelector("#timeline-order")?.focus({ preventScroll: true });
    window.scrollTo(0, y);
  });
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
  setView(seriesPath(s.id), `${s.name} · 关联作品 - 诶嘿漫谈部`);
  const members = [s, ...pages.relatedWorks(s.id)];
  const cards = members.map(card).join("");
  main.innerHTML = `<div class="page-wrap">${backLink(workPath(s.id), s.name, history.state?.previousRoute)}
    <div class="page-title"><h1>《${esc(s.name)}》的关联作品</h1><p>${members.length} 部（含本作） · ${external(`https://bgm.tv/subject/${s.id}/relations/graph`, "Bangumi 关联图 ↗", "text-link")}</p></div>
    <div class="anime-grid">${cards}</div></div>`;
}
function animePage(id) {
  const s = worksById.get(Number(id));
  if (!s) return notFound();
  setView(workPath(s.id));
  main.innerHTML = pages.workPage(s, {
    timelineOrder, preferDanmaku, previous: history.state?.previousRoute, catalog: catalogNavigation.url,
  });
  bindRelations();
  bindTimelineControls(() => animePage(id));
  showSummary(s.id);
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
      return formatSummary(summary);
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
  text.innerHTML = summary;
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
function videosPage() {
  const recordings = pages.recordings;
  const quartersByVideo = new Map(recordings.map(v => {
    const date = dateOf(v);
    const start = quarterStartMonth(date.slice(5, 7));
    return [v, start ? date.slice(0, 4) + start : ""];
  }));
  const quarters = [...new Set(quartersByVideo.values())].filter(Boolean);
  const presenters = ["大鼻子叔叔", "诶嘿酱", "泛哥哥"];
  const presenter = presenters[Math.floor(Math.random() * presenters.length)];
  const params = readRoute(location).params;
  let selectedType = Object.hasOwn(pages.recordingPageNames, params.get("type")) ? params.get("type") : "all";
  const quarterParam = params.get("quarter");
  const validQuarter = quarters.includes(quarterParam);
  const yearParam = params.get("year");
  const validYear = quarters.some(quarter => quarter.slice(0, 4) === yearParam);
  let selectedYear = validQuarter ? quarterParam.slice(0, 4) : validYear ? yearParam : "all";
  let selectedSeason = validQuarter ? quarterParam.slice(4) : "all";
  let pageNumber = params.get("page") || 1;
  main.innerHTML = pages.videoShell({presenter});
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
    const paged = paginate(matches, pageNumber, VIDEO_PAGE_SIZE);
    pageNumber = paged.page;
    const filters = new URLSearchParams();
    if (selectedType !== "all") filters.set("type", selectedType);
    if (selectedSeason !== "all") filters.set("quarter", datePrefix);
    else if (selectedYear !== "all") filters.set("year", selectedYear);
    const urlFor = n => listUrl("videos", filters, n);
    setView(urlFor(pageNumber));
    main.querySelector("#video-list").innerHTML = paged.items.map(v => pages.videoRow(v, selectedType)).join("") ||
      '<p class="search-no-clips">当前筛选下没有录播。</p>';
    renderPagination(main.querySelector("#pagination"), paged, main.querySelector(".video-page-title h1"), urlFor, target => {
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
  const requestedType = readRoute(location).params.get("type");
  const type = requestedType === "screening" && recordingKinds(v).includes("screening") ? "screening" : "all";
  setView(recordingPath(v, type === "screening"));
  main.innerHTML = pages.videoPage(v, {type, preferDanmaku, previous: history.state?.previousRoute});
}
function aboutPage() {
  setView("/about/");
  main.innerHTML = aboutMarkup(aboutCopy, timelineContributors(data));
}
function notFound() {
  main.innerHTML = missingMarkup;
  document.title = missingMeta.title;
  description.content = missingMeta.description;
  canonical.removeAttribute("href");
  if (!document.querySelector('meta[name="robots"]')) {
    document.head.insertAdjacentHTML("beforeend", '<meta name="robots" content="noindex">');
  }
}
function render() {
  clearTimeout(searchTimer);
  summaryObserver?.disconnect();
  relationsObserver?.disconnect();
  const r = readRoute(location);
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
  document.querySelector('[data-nav="anime"]').setAttribute("href", catalogNavigation.url);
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
  pages = createPages(data, config, metadata.relations);
  ({ worksById, recordingsById } = pages);
  // Direct visits already have this summary. SPA visits still load just the selected work.
  const summary = main.querySelector("#subject-summary-text");
  const initial = readRoute({pathname: location.pathname, hash: ""});
  if (summary && initial.page === "anime") summaries.set(Number(initial.id), summary.innerHTML);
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
  const navigate = () => {
    if (!Object.hasOwn(history.state || {}, "previousRoute")) {
      const scrollY = currentUrl() === catalogNavigation.url ? catalogNavigation.y : 0;
      history.replaceState({ previousRoute: null, scrollY }, "");
    }
    const y = history.state.scrollY;
    render();
    const route = readRoute(location);
    analytics.page(route.page === "anime" && worksById.has(Number(route.id)) ? Number(route.id) : null);
    main.focus({ preventScroll: true });
    requestAnimationFrame(() => window.scrollTo({ top: y, behavior: "instant" }));
  };
  visit = url => {
    if (url === currentUrl()) return;
    savePosition();
    if (readRoute(location).page === "home") rememberCatalog(currentUrl(), window.scrollY);
    history.pushState({ previousRoute: currentUrl(), scrollY: url === catalogNavigation.url ? catalogNavigation.y : 0 }, "", url);
    navigate();
  };
  navigate();
  delete document.body.dataset.static;
  void startArtwork();
  window.addEventListener("popstate", navigate);
  document.addEventListener("click", followLink);
  bindQuickSearch();
  document.addEventListener(
    "error",
    (e) => {
      if (e.target instanceof HTMLImageElement) e.target.hidden = true;
    },
    true,
  );
} catch (error) {
  console.error(error);
  main.querySelectorAll(".anime-card picture source").forEach(source => source.remove());
  main.insertAdjacentHTML("beforebegin", '<p role="alert" class="static-note">互动功能暂时无法加载，仍可通过链接浏览档案。<button type="button">重新加载</button></p>');
  document.querySelector(".static-note button").onclick = () => location.reload();
}
