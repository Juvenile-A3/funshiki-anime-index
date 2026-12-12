import { parseRoute } from "./domain.mjs";

export const VIDEO_PAGE_SIZE = 48;
export const workPath = id => `/anime/${id}/`;
export const seriesPath = id => workPath(id) + "#series";
export const recordingPath = (v, screeningOnly = false) =>
  `/video/${v.bvid}/${screeningOnly ? "#?type=screening" : ""}`;

export function listPath(section, number = 1) {
  const base = section === "recent" ? "/" : `/${section}/`;
  return base + (number > 1 ? `page/${number}/` : "");
}

// Only the unfiltered directories have indexable pagination. Keep searches,
// temporary filters and playback preferences out of HTTP requests.
export function listUrl(section, params, page) {
  const filters = new URLSearchParams(params);
  filters.delete("page");
  const works = section === "anime";
  if (!filters.size) return listPath(works ? "recent" : section, page);
  if (works && filters.size === 1 && filters.has("quick")) {
    if (filters.get("quick") === "all") return listPath(section, page);
    if (filters.get("quick") === "recent") return listPath("recent", page);
  }
  if (page > 1) filters.set("page", page);
  return (works ? "/" : "/videos/") + (filters.size ? "#?" + filters : "");
}

export function readRoute({ pathname, hash }) {
  if (hash.startsWith("#/")) return parseRoute(hash);
  const path = pathname.replace(/index\.html$/, "");
  const params = new URLSearchParams(hash.startsWith("#?") ? hash.slice(2) : "");
  const list = /^\/(?:(anime|videos)\/)?(?:page\/([1-9]\d*)\/)?$/.exec(path);
  if (list) {
    if (list[1] === "anime") params.set("quick", "all");
    if (list[2]) params.set("page", list[2]);
    return { page: list[1] === "videos" ? "videos" : "home", params };
  }
  const work = /^\/anime\/([1-9]\d*)\/$/.exec(path);
  if (work) return { page: hash === "#series" ? "series" : "anime", id: work[1], params };
  const video = /^\/video\/(BV[\da-zA-Z]{10})\/$/.exec(path);
  if (video) return { page: "video", id: video[1], params };
  return { page: path === "/about/" ? "about" : "missing", params };
}
