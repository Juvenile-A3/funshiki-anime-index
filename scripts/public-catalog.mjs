import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { isIndexedSegment, recordingKinds } from '../site/domain.mjs';
import settings from '../config/site.json' with { type: 'json' };

const pick = (value, keys) => Object.fromEntries(keys.filter(k => Object.hasOwn(value, k)).map(k => [k, value[k]]));
const target = value => pick(value, ['p','cid','seconds','end_seconds','variant']);

const page = value => pick(value, ['p','cid','duration','title','variant','verification']);

export function publicCatalog(input) {
  const hidden = new Set(settings.hidden_recording_kinds);
  const works = new Set(), recordings = new Set();
  for (const e of input.segments) {
    if (e.hidden || !isIndexedSegment(e) || !e.subject_ids.length) throw new Error('存在未公开切片，请重新导出');
    recordings.add(e.bvid);
    for (const id of e.subject_ids) works.add(id);
  }
  if (input.subjects.some(s => s.hidden || !works.has(s.id)) ||
      input.videos.some(v => v.hidden || !recordings.has(v.bvid) || recordingKinds(v).some(k => hidden.has(k)))) {
    throw new Error('存在未公开作品或录播，请重新导出');
  }
  const result = {
    schema_version: input.schema_version,
    subjects: input.subjects.map(s => pick(s, ['id','name','original_name','aliases','search_aliases','type','platform','air_date','quarter','image','summary','collection_bvids'])),
    videos: input.videos.map(v => ({
      ...pick(v, ['bvid','title','kind','live_date','published_date','screening_series']),
      ...(v.also?.length ? {also:[...v.also]} : {}),
      ...(v.screening_playback ? {screening_playback:{
        bvid:v.screening_playback.bvid, pages:v.screening_playback.pages.map(page),
      }} : {}),
      pages: v.pages.map(page),
    })),
    segments: input.segments.map(e => ({
      ...pick(e, ['id','bvid','text','subject_ids','kind','cross_p','playback_bvid','program_views']),
      source: pick(e.source || {}, ['type','author','url','original_text']),
      targets: e.targets.map(target),
      ...(e.estimated_end ? {estimated_end:pick(e.estimated_end, ['p','seconds'])} : {}),
      ...(e.playback_targets ? {playback_targets:e.playback_targets.map(target)} : {}),
    })),
  };
  return {...result, version:createHash('sha256').update(JSON.stringify(result)).digest('hex').slice(0,16)};
}

export function assertPublicCatalog(input) {
  if (JSON.stringify(input) !== JSON.stringify(publicCatalog(input))) {
    throw new Error('公开索引包含未允许的字段，或版本摘要不匹配。');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [source, destination] = process.argv.slice(2);
  if (!source || !destination) throw new Error('需要输入与输出 JSON 路径');
  const catalog = publicCatalog(JSON.parse(await readFile(source, 'utf8')));
  await writeFile(destination, JSON.stringify(catalog, null, 2) + '\n');
}
