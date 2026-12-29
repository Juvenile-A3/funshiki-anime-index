export const normalize = (value) =>
  String(value ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]/gu, "");
export const escapeHtml = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
export function formatTime(value) {
  const n = Math.floor(value);
  if (!Number.isFinite(n) || n < 0) return "—";
  return [Math.floor(n / 3600), Math.floor(n / 60) % 60, n % 60]
    .map((x) => String(x).padStart(2, "0"))
    .join(":");
}
export function videoUrl(bvid, p, seconds, preRoll = 0) {
  if (
    !/^BV[0-9A-Za-z]{10}$/.test(bvid) ||
    !Number.isInteger(p) ||
    p < 1 ||
    !Number.isFinite(seconds) ||
    seconds < 0
  )
    return null;
  return `https://www.bilibili.com/video/${bvid}/?p=${p}&t=${Math.max(0, Math.round((seconds - preRoll) * 1000) / 1000)}`;
}
export const recordingDate = (v) => v?.live_date || v?.published_date || "";
export function sortRecordings(recordings) {
  return [...recordings].sort((a, b) => recordingDate(b).localeCompare(recordingDate(a)));
}
export function compareSegmentStart(a, b) {
  const first = a.targets[0], second = b.targets[0];
  return first.p - second.p || first.seconds - second.seconds;
}
export const programNames = {talk:"杂谈回",screening:"放映会",tea:"茶话会",op_ed:"OP/ED 鉴赏",life_talk:"生活杂谈",watch_party:"观影会"};
export function recordingKinds(v) {
  const primary = v.kind || (v.title?.includes("燃来") ? "screening" : v.title?.includes("茶话会") ? "tea" : "talk");
  return [primary, ...(v.also || []).filter(k => k !== primary)];
}
export function recordingView(v, requested) {
  const kinds = recordingKinds(v);
  return kinds.includes(requested) ? requested : kinds[0];
}
export function screeningEntries(video, clips) {
  // Legacy screening cards use the public label instead of a guide source.
  return clips.filter(e => e.program_views?.includes('screening') ??
    (e.source.type === 'screening-guide' || (video.kind === 'screening' && e.text === '放映会')));
}
export function recordingEntries(video, clips, type) {
  return type === 'screening' ? screeningEntries(video, clips) : clips;
}
export function indexWorkRelations(snapshot, worksById) {
  const index = new Map();
  for (const id of worksById.keys()) {
    const { direct = [], series = [] } = snapshot[id] || {};
    const targets = [...direct.map(([target]) => target), ...series];
    index.set(id, new Set(targets.filter(target => target !== id && worksById.has(target))));
  }
  return index;
}

export function clipSeriesRepresentative(subjectIds, relations) {
  const ids = [...new Set(subjectIds)];
  if (ids.length < 2) return null;
  let best = null;
  let bestCoverage = 0;
  for (const id of ids) {
    const targets = relations.get(id);
    if (!targets?.size) continue;
    const coverage = ids.filter(other => targets.has(other)).length;
    if (coverage > bestCoverage ||
        (best !== null && coverage === bestCoverage && targets.size > relations.get(best).size)) {
      best = id;
      bestCoverage = coverage;
    }
  }
  return best;
}
export function totalDuration(entries) {
  // Union overlapping source intervals; alternate playback versions are not added twice.
  const groups = new Map();
  let incomplete = false;
  for (const e of entries) for (const t of e.targets || []) {
    if (!Number.isFinite(t.end_seconds)) { incomplete = true; continue; }
    const key = `${e.playback_bvid || e.bvid}:${t.p}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push([t.seconds, t.end_seconds]);
  }
  let seconds = 0;
  for (const intervals of groups.values()) {
    intervals.sort((a,b)=>a[0]-b[0]);
    let start = 0, end = 0;
    for (const [a,b] of intervals) {
      if (a > end) { seconds += end-start; start=a; }
      end=Math.max(end,b);
    }
    seconds += end-start;
  }
  return {seconds, incomplete, label: `${incomplete ? '至少 ' : ''}${segmentDuration({targets:[{seconds:0,end_seconds:seconds}]})}`};
}

export function screeningSubjectIds(entries) {
  const screened = entries.filter(entry =>
    entry.program_views?.includes('screening') || entry.source?.type === 'screening-guide' ||
    (entry.text !== '简短提及' && totalDuration([entry]).seconds > 180)
  );
  return [...new Set(screened.flatMap(entry => entry.subject_ids))];
}

export function episodeProgress(subject, recording) {
  const date = recordingDate(recording);
  if (subjectCategory(subject) !== 'anime' || !date) return '';
  const cutoffDay = new Date(`${date}T00:00:00Z`);
  const daysBack = recording.live_date ? 1 : 2;
  cutoffDay.setUTCDate(cutoffDay.getUTCDate() - daysBack);
  const cutoff = cutoffDay.toISOString().slice(0, 10);
  if (!['TV','WEB'].includes(subject.platform)) {
    return !subject.air_date || subject.air_date > cutoff ? '预告' : '完结';
  }
  const airing = subject.airing;
  const episodes = (airing?.episodes || []).filter(e => /^\d{4}-\d{2}-\d{2}$/.test(e.broadcast_date));
  const aired = episodes.filter(e => e.broadcast_date <= cutoff);
  if (subject.air_date && subject.air_date > cutoff && !aired.length) return '预告';
  if (/^\d{4}-\d{2}-\d{2}$/.test(airing?.confirmed_end) && airing.confirmed_end <= cutoff) return '完结';
  if (airing?.episode_count > 0 && episodes.length >= airing.episode_count && aired.length === episodes.length) return '完结';
  if (aired.length) return `#${Math.max(...aired.map(e=>e.number))}`;
  return subject.air_date ? '' : '预告';
}
export function segmentTimeRange(entry) {
  const first = entry.targets[0];
  const last = entry.targets.at(-1);
  const estimated = !Number.isFinite(last.end_seconds) && entry.estimated_end;
  const end = estimated || { p: last.p, seconds: last.end_seconds };
  const showParts = entry.cross_p || end.p !== first.p;
  const label = ({p, seconds}) => `${showParts ? `P${p} ` : ""}${formatTime(seconds)}`;
  return {
    start: label(first),
    end: Number.isFinite(end.seconds) ? `${label(end)}${estimated ? "（暂估）" : ""}` : "",
  };
}
export function segmentPlaybackTargets(entry) {
  return entry.playback_targets || [entry.targets[0]];
}
export function preferredPlaybackTarget(entry, preferDanmaku) {
  const targets = segmentPlaybackTargets(entry);
  const variant = preferDanmaku ? "danmaku" : "normal";
  return targets.find(target => target.variant === variant) || targets[0] || entry.targets[0];
}
export function segmentDuration(entry) {
  if (entry.targets.some(t => t.end_seconds === undefined)) return `起点 ${formatTime(entry.targets[0].seconds)}`;
  const seconds = Math.round(entry.targets.reduce((sum, t) => sum + Math.max(0, (t.end_seconds ?? t.seconds) - t.seconds), 0));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds % 3600 / 60);
  const rest = seconds % 60;
  return `${hours ? `${hours} 小时 ` : ""}${minutes ? `${minutes} 分 ` : ""}${rest || !seconds ? `${rest} 秒` : ""}`.trim() + (entry.cross_p ? "（跨P）" : "");
}
export function quarterLabel(value) {
  return !value || value === "999999" ? "未定档" : `${value.slice(0, 4)} 年 ${Number(value.slice(4))} 月`;
}
export function parseRoute(hash) {
  const [path, query = ""] = (hash.replace(/^#/, "") || "/").split("?");
  const bits = path.split("/").filter(Boolean);
  return {
    page: bits[0] || "home",
    id: bits[1] || "",
    params: new URLSearchParams(query),
  };
}
const subjectIndexes = new WeakMap();
// Catalogs are immutable after loading. Build associations and search text once.
export function indexSubjects(data) {
  if (subjectIndexes.has(data)) return subjectIndexes.get(data);
  const videoMap = new Map(data.videos.map((v) => [v.bvid, v]));
  const entries = new Map(data.subjects.map((s) => [s.id, []]));
  for (const segment of data.segments) {
    if (isIndexedSegment(segment)) {
      for (const id of new Set(segment.subject_ids)) entries.get(id)?.push(segment);
    }
  }
  const index = data.subjects.map((s) => {
    const segments = entries.get(s.id);
    const latest = segments.reduce((date, e) => {
      const next = recordingDate(videoMap.get(e.bvid));
      return next > date ? next : date;
    }, "");
    const mentionCount = new Set(segments.map(e => e.bvid)).size;
    const discussionSeconds = Math.round(totalDuration(segments.filter(e =>
      e.source?.type !== 'screening-guide' && videoMap.get(e.bvid)?.kind !== 'screening')).seconds * 1000) / 1000;
    const searchTags = subjectCategory(s) === "game"
      ? [...(s.game_genres || []), ...subjectSubtypes(s).flatMap(genre => [genre, ...(gameGenreAliases[genre] || [])])].map(normalize)
      : [];
    return { ...s, segments, latest, mentionCount, discussionSeconds, searchTags,
      searchText: normalize([s.name, s.original_name, ...s.aliases, ...(s.search_aliases || [])].join(" ")) };
  });
  subjectIndexes.set(data, index);
  return index;
}
export function findSegments(data, query, allowedSubjectIds = null, excludedSubjectIds = new Set()) {
  const terms = query.trim().split(/\s+/).map(normalize).filter(Boolean);
  if (!terms.length) return [];
  const subjects = new Map(data.subjects.map(s=>[s.id, s]));
  const videos = new Map(data.videos.map(v=>[v.bvid,v]));
  return data.segments.filter(e => {
    if (!isIndexedSegment(e) || !e.subject_ids.length || e.subject_ids.some(id=>excludedSubjectIds.has(id)) || (allowedSubjectIds && !e.subject_ids.some(id=>allowedSubjectIds.has(id)))) return false;
    const text = normalize([e.text, e.source?.original_text, ...e.subject_ids.flatMap(id=>{
      const s=subjects.get(id); return s ? [s.name,s.original_name,...s.aliases,...(s.search_aliases||[])] : [];
    })].join(' '));
    return terms.every(t=>text.includes(t));
  }).sort((a,b)=>recordingDate(videos.get(b.bvid)).localeCompare(recordingDate(videos.get(a.bvid))) || a.bvid.localeCompare(b.bvid) || compareSegmentStart(a, b));
}

// A full page fills complete rows at every layout: 5, 3 or 2 columns.
export const CATALOG_PAGE_SIZE = 60;
export function paginate(items, requested = 1, size = CATALOG_PAGE_SIZE) {
  const pages = Math.max(1, Math.ceil(items.length / size));
  const page = Math.max(1, Math.min(pages, Math.floor(Number(requested)) || 1));
  return { items: items.slice((page - 1) * size, page * size), page, pages, total: items.length };
}

export function findSubjects(
  data,
  query = "",
  period = "all",
  sort = "recent",
  category = "all",
  quarter = "all",
) {
  const terms = query.trim().split(/\s+/).map(normalize).filter(Boolean);
  return indexSubjects(data)
    .filter(
      (s) =>
        s.segments.length && (category === "all" || subjectCategory(s) === category) &&
        terms.every(
          (t) =>
            normalize(s.id).includes(t) ||
            s.searchText.includes(t) || s.searchTags.includes(t),
        ) &&
        (period === "all" || (s.quarter ? (s.quarter === "999999" ? null : s.quarter) : s.air_date)?.startsWith(period)) &&
        (quarter === "all" || s.quarter === quarter),
    )
    .sort((a, b) => sort === "count"
      ? compareMentions(a, b)
      : b.latest.localeCompare(a.latest) || compareMentions(a, b));
}
function compareMentions(a, b) {
  return b.mentionCount - a.mentionCount || b.discussionSeconds - a.discussionSeconds ||
    b.latest.localeCompare(a.latest) || a.name.localeCompare(b.name, "zh-CN");
}
export const seasonNames = { "01": "冬季", "04": "春季", "07": "夏季", "10": "秋季" };
export function quarterStartMonth(month) {
  if (!/^(0?[1-9]|1[0-2])$/.test(month)) return "";
  return String(Math.floor((Number(month) - 1) / 3) * 3 + 1).padStart(2, "0");
}

const dateQuarter = (value) => value ? value.slice(0, 4) + quarterStartMonth(value.slice(5, 7)) : "";
export function timelineContributors(data) {
  const authors = new Map();
  const videos = new Map((data.videos || []).map(v => [v.bvid, v]));
  for (const entry of data.segments) {
    const source = entry.source;
    if (source?.type !== "library-timeline" || videos.get(entry.bvid)?.kind === "screening" || !source.author) continue;
    if (source.author === "转录整理") continue;
    if (!authors.has(source.author)) authors.set(source.author, new Set());
    authors.get(source.author).add(entry.bvid);
  }
  return [...authors].map(([name, entries]) => ({name, count: entries.size}))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "zh-CN"));
}

export function recordingCoverage(recordings) {
  const dates = Array.from(recordings, recordingDate).filter(Boolean).sort();
  return { from: dates[0] || "", to: dates.at(-1) || "" };
}

const gameGenres = {
  "Galgame": ["VN"],
  "RPG": ["ARPG", "CRPG", "DRPG", "JRPG", "MMORPG", "SRPG"],
  "动作/冒险": ["AAVG", "ACT", "ADV", "AVG", "FPS", "FTG", "Horror", "MOBA", "Platform", "STG", "Survival", "TPS"],
  "策略/模拟": ["Fly", "RTS", "RTT", "SIM", "SLG", "Sandbox", "Strategy", "TBS", "TBT"],
  "音游": ["MUG", "Rhythm"],
  "其他": ["CCG", "DBG", "EDU", "PUZ", "RAC", "Roguelike", "SPG", "TAB", "TCG", "休闲", "桌游"],
  "手游": [],
};
const gameGenreAliases = {
  "Galgame": ["Galgame／视觉小说", "视觉小说"],
  "RPG": ["角色扮演"],
  "动作/冒险": ["动作与冒险"],
  "策略/模拟": ["策略与模拟"],
  "其他": ["其他游戏"],
};
const gameGenreByTag = new Map(Object.entries(gameGenres).flatMap(([genre, tags]) =>
  [genre, ...tags, ...(gameGenreAliases[genre] || [])].map(tag => [normalize(tag), genre])));
const generalAdventureTags = new Set(["adv", "avg"]);

function subjectSubtypes(s) {
  if (subjectCategory(s) === "game") {
    const tags = (s.game_genres || []).map(normalize);
    // Generic adventure tags can accompany more specific genres, including visual novels.
    const genres = new Set(tags.filter(tag => !generalAdventureTags.has(tag)).map(tag => gameGenreByTag.get(tag)).filter(Boolean));
    const mobile = genres.delete("手游");
    if (!genres.size && s.platform !== "桌游" && tags.some(tag => generalAdventureTags.has(tag))) genres.add("动作/冒险");
    if (mobile) genres.add("手游");
    if (genres.size > 1) genres.delete("其他");
    return genres.size ? [...genres] : ["其他"];
  }
  return s.platform && s.platform !== categories[subjectCategory(s)] ? [s.platform] : [];
}

export function subtypeCounts(subjects) {
  const counts = new Map();
  for (const s of subjects) for (const name of new Set(subjectSubtypes(s))) {
    counts.set(name, (counts.get(name) || 0) + 1);
  }
  return [...counts].sort(([a, n], [b, m]) => m - n || a.localeCompare(b, "zh-CN"));
}

function releaseQuarter(s) {
  if (s.air_date) return dateQuarter(s.air_date);
  if (s.quarter && s.quarter !== "999999") return s.quarter.slice(0, 4) + quarterStartMonth(s.quarter.slice(4));
  return "undated";
}

// Resolve parents first so an unavailable child never hides its parent's results.
export function catalogFilters(subjects, requested, availableSubjects = subjects) {
  const category = requested.category || "all";
  const typed = subjects.filter(s => category === "all" || subjectCategory(s) === category);
  const subtypes = category === "all" ? [] : subtypeCounts(typed);
  const requestedSubtype = category === "game" ? gameGenreByTag.get(normalize(requested.subtype)) : requested.subtype;
  const subtype = category !== "all" && requestedSubtype && availableSubjects.some(s =>
    subjectCategory(s) === category && subjectSubtypes(s).includes(requestedSubtype)) ? requestedSubtype : "all";
  const dated = typed.filter(s => subtype === "all" || subjectSubtypes(s).includes(subtype))
    .map(subject => ({subject, quarter: releaseQuarter(subject)}));
  const keys = new Set(dated.map(row => row.quarter));
  const years = [...new Set([...keys].filter(q => q !== "undated").map(q => q.slice(0, 4)))].sort().reverse();
  if (keys.has("undated")) years.push("undated");
  const seasonStarts = Object.keys(seasonNames).sort();
  const seasonsByYear = new Map(years.map(y => [y, seasonStarts.filter(start => keys.has(y + start))]));
  const isYear = /^\d{4}$/.test(requested.year);
  const year = isYear || requested.year === "undated" ? requested.year : "all";
  const season = isYear && Object.hasOwn(seasonNames, requested.season) ? requested.season : "all";
  const prefix = year + (season === "all" ? "" : season);
  return {subtypes, subtype, years, year, seasonsByYear, season, subjects: dated
    .filter(row => year === "all" || row.quarter.startsWith(prefix)).map(row => row.subject)};
}

const catalogDay = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai" });
const isoDay = date => date.toISOString().slice(0, 10);

function recentDiscussions(subjects, videos, day) {
  const today = isoDay(day);
  const priorityDay = new Date(day);
  priorityDay.setUTCDate(priorityDay.getUTCDate() - 29);
  const priorityCutoff = isoDay(priorityDay);
  day.setUTCDate(day.getUTCDate() - 89);
  const cutoff = isoDay(day);
  const recentDates = new Map(videos.filter(v => {
    const kinds = recordingKinds(v);
    return v.kind !== "screening" && (kinds.length !== 1 || kinds[0] !== "op_ed");
  })
    .map(v => [v.bvid, recordingDate(v)]).filter(([, date]) => date >= cutoff && date <= today));
  return subjects.flatMap(s => {
    const entries = s.segments.filter(e => e.source?.type !== "screening-guide" && recentDates.has(e.bvid));
    if (!entries.length) return [];
    const recordings = new Set(entries.map(e => e.bvid));
    const latest = [...recordings].map(bvid => recentDates.get(bvid)).sort().at(-1);
    const discussionSeconds = Math.round(totalDuration(entries).seconds * 1000) / 1000;
    if (recordings.size === 1 && discussionSeconds < 10 * 60) return [];
    const recent = { mentionCount: recordings.size, latest, discussionSeconds };
    return [{ ...s, recent }];
  }).sort((a, b) => Number(b.recent.latest >= priorityCutoff) - Number(a.recent.latest >= priorityCutoff) ||
    b.recent.mentionCount - a.recent.mentionCount ||
    b.recent.latest.localeCompare(a.recent.latest) || b.recent.discussionSeconds - a.recent.discussionSeconds ||
    a.name.localeCompare(b.name, "zh-CN"));
}

function lastPossibleReleaseDay(value) {
  if (value.length === 4) return `${value}-12-31`;
  if (value.length === 7) {
    const [year, month] = value.split("-").map(Number);
    return isoDay(new Date(Date.UTC(year, month, 0)));
  }
  return value;
}

function completedForTimeMachine(subject, today, completed, ongoing) {
  if (ongoing.has(subject.id)) return false;
  if (completed.has(subject.id)) return true;
  if (subjectCategory(subject) !== "anime") return false;
  if (subject.platform === "剧场版") return true;
  const airing = subject.airing;
  if (!airing || (airing.end && lastPossibleReleaseDay(airing.end) > today)) return false;
  if (airing.confirmed_end && airing.confirmed_end <= today) return true;
  const aired = (airing.episodes || []).filter(e => /^\d{4}-\d{2}-\d{2}$/.test(e.broadcast_date) && e.broadcast_date <= today);
  return airing.episode_count > 0 && new Set(aired.map(e => e.number)).size >= airing.episode_count;
}

function timeMachineSubjects(subjects, allSubjects, today, cutoff, policy) {
  const completed = new Set(policy.completed);
  const ongoing = new Set(policy.ongoing);
  const releases = new Map(allSubjects.filter(s => subjectCategory(s) === "anime").map(s => [s.id, s.air_date]));
  const oldEnough = date => date && lastPossibleReleaseDay(date) <= cutoff;
  return subjects.filter(s => {
    if (!oldEnough(s.air_date) || !completedForTimeMachine(s, today, completed, ongoing)) return false;
    const context = policy.context_only?.[s.id] || [];
    return s.segments.some(e => !context.some(({anime, segments}) =>
      segments.includes(e.id) && e.subject_ids.includes(anime) && !oldEnough(releases.get(anime))));
  }).sort((a, b) => b.air_date.localeCompare(a.air_date));
}

export function findHomeSubjects(data, {
  query = "", category = "all", quarter = "all", quickFilter = "recent", now = new Date(), timeMachine = {},
} = {}) {
  const selectedQuarter = quarter === "999999" ? "undated" : quarter;
  const subjects = findSubjects(data, query, "all", "count", category)
    .filter(s => selectedQuarter === "all" || releaseQuarter(s) === selectedQuarter);
  const today = catalogDay.format(now);
  const day = new Date(`${today}T00:00:00Z`);
  if (quickFilter === "recent" || quickFilter === "current") return recentDiscussions(subjects, data.videos, day);
  if (quickFilter === "time-machine") {
    const month = day.getUTCMonth();
    day.setUTCFullYear(day.getUTCFullYear() - 10);
    if (day.getUTCMonth() !== month) day.setUTCDate(0);
    return timeMachineSubjects(subjects, data.subjects, today, isoDay(day), timeMachine);
  }
  if (quickFilter === "satellite") {
    return subjects.filter(s => s.air_date ? s.air_date > today : s.upcoming)
      .sort((a, b) => (a.air_date || "9999").localeCompare(b.air_date || "9999"));
  }
  return subjects;
}

export function validateCatalog(data) {
  if (data.schema_version !== 1) throw new Error("不支持的数据版本");
  for (const key of ["subjects", "videos", "segments"])
    if (!Array.isArray(data[key])) throw new Error(`缺少 ${key}`);
  const subjects = new Set(data.subjects.map((s) => s.id));
  if (subjects.size !== data.subjects.length) throw new Error("重复作品 ID");
  data.subjects.forEach(validateSubject);
  const videos = new Map(data.videos.map((v) => [v.bvid, v]));
  if (videos.size !== data.videos.length) throw new Error("重复视频 ID");
  for (const v of data.videos) {
    if (v.also && (!Array.isArray(v.also) || new Set([v.kind,...v.also]).size !== v.also.length+1 ||
        v.also.some(k => !Object.hasOwn(programNames,k)))) throw new Error("无效录播分类");
    if (v.kind && !Object.hasOwn(programNames,v.kind)) throw new Error("未公开的录播分类 "+v.bvid);
    if (v.screening_playback && (!/^BV[0-9A-Za-z]{10}$/.test(v.screening_playback.bvid) ||
        !Array.isArray(v.screening_playback.pages))) throw new Error("无效放映回放 " + v.bvid);
  }
  const ids = new Set();
  for (const e of data.segments) {
    if (ids.has(e.id)) throw new Error(`重复时点 ${e.id}`);
    ids.add(e.id);
    if (!Object.hasOwn(contentKinds, e.kind)) throw new Error(`无效分类 ${e.id}`);
    if (!isIndexedSegment(e) && e.subject_ids.length) throw new Error(`非作品话题不能关联作品 ${e.id}`);
    if (!videos.has(e.bvid) || e.subject_ids.some((id) => !subjects.has(id)))
      throw new Error(`无效关联 ${e.id}`);
    const recording = videos.get(e.bvid);
    if (Object.hasOwn(e, 'program_views') && (!Array.isArray(e.program_views) ||
        e.program_views.length !== 2 || !e.program_views.includes('talk') || !e.program_views.includes('screening') ||
        e.program_views.some(type => !recordingKinds(recording).includes(type))))
      throw new Error(`无效切片节目分类 ${e.id}`);
    if (!e.targets.length) throw new Error(`缺少视频目标 ${e.id}`);
    if (e.cross_p && (e.targets.length < 2 || e.targets.some((t, i) => t.p !== e.targets[0].p + i)))
      throw new Error(`无效跨P分组 ${e.id}`);
    for (const t of [...e.targets, ...(e.playback_targets || [])]) {
      const playback = e.playback_bvid ? recording.screening_playback : recording;
      const page = playback?.bvid === (e.playback_bvid || e.bvid) &&
        playback.pages.find(p => p.cid === t.cid && p.p === t.p);
      if (
        !page ||
        (page.duration !== null && t.seconds > page.duration) ||
        (page.duration === null && !(e.source.type === "archive-csv" && page.verification === "csv-linked" && t.cid === null)) ||
        (t.end_seconds !== undefined && (!Number.isFinite(t.end_seconds) || t.end_seconds <= t.seconds || (page.duration !== null && t.end_seconds > page.duration))) ||
        !videoUrl(e.playback_bvid || e.bvid, t.p, t.seconds)
      )
        throw new Error(`无效视频时点 ${e.id}`);
    }
  }
  return true;
}

export const categories = { anime: "动画", book: "书籍", game: "游戏", music: "音乐", live: "三次元", unknown: "类型待确认" };
const contentKinds = { indexed: true, discussion: true, watch: true, pv: true, general: true, life: true, new_video: true };
export const isIndexedSegment = (entry) => !["life", "new_video"].includes(entry.kind);
export function subjectCategory(s) {
  if (s.type === 0) return "unknown";
  if (s.type === 6) return "live";
  if (s.type === 3) return "music";
  if (s.type === 4) return "game";
  if (s.type === 1) {
    return "book";
  }
  return "anime"; // Existing schema v1 animation records omit type.
}
export function validateSubject(s) {
  if (s.collection_bvids !== undefined && (!Array.isArray(s.collection_bvids) ||
      s.collection_bvids.some(id => typeof id !== "string" || !/^BV[0-9A-Za-z]{10}$/.test(id)) ||
      new Set(s.collection_bvids).size !== s.collection_bvids.length)) throw new Error("无效合集视频");
  if (!Number.isSafeInteger(s.id) || s.id < 1 || (s.type !== undefined && ![0, 1, 2, 3, 4, 6].includes(s.type)) ||
      typeof s.name !== "string" || !s.name.trim() || typeof s.original_name !== "string" ||
      !Array.isArray(s.aliases) || s.aliases.some(a => typeof a !== "string")) throw new Error("无效作品数据");
}
