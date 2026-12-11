import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recordingKinds, recordingEntries, screeningEntries } from '../site/domain.mjs';
import { readFile } from 'node:fs/promises';
import { validateCatalog, findSubjects, quarterLabel, videoUrl, subjectCategory, segmentDuration, segmentPlaybackTargets, preferredPlaybackTarget } from '../site/domain.mjs';
const data = JSON.parse(await readFile(new URL('../data/catalog.json', import.meta.url), 'utf8'));

test('published catalog resolves every subject and clip', () => assert.equal(validateCatalog(data), true));
test('reviewed work topics extend the recording roster from 2022 onward', () => {
  const videos = new Map(data.videos.map(v => [v.bvid,v]));
  assert.deepEqual([...new Set(data.videos.flatMap(recordingKinds))].sort(), ['life_talk','op_ed','screening','talk','tea','watch_party']);
  const discussions = data.videos.filter(v => v.kind !== 'screening');
  assert.deepEqual([...new Set(discussions.map(v => (v.live_date || v.published_date).slice(0,4)))].sort(),
    ['2022','2023','2024','2025','2026']);
  assert.ok(discussions.every(v => data.segments.some(e => e.bvid === v.bvid)));
  assert.ok(data.segments.some(e => e.bvid === 'BV1p81gzaE1z' && e.source.type === 'archive-csv'));
  for (const bid of ['BV1sa4y1Y74K','BV1vt411q729','BV1gt411Y7Ec']) assert.ok(!videos.has(bid));
  for (const bid of ['BV1iP411d7V5','BV1wPxbzeEpw','BV1B3411Y7fL']) {
    assert.deepEqual(recordingKinds(videos.get(bid)), ['talk','screening']);
    assert.ok(data.segments.some(e => e.bvid === bid && e.source.type === 'library-timeline'));
    assert.ok(!('topic_points' in videos.get(bid)));
  }
  const battle = screeningEntries(videos.get('BV1iP411d7V5'), data.segments.filter(e => e.bvid === 'BV1iP411d7V5'));
  assert.equal(battle.length, 30);
  const allBattle = data.segments.filter(e => e.bvid === 'BV1iP411d7V5');
  const talk = recordingEntries(videos.get('BV1iP411d7V5'), allBattle, 'talk');
  assert.deepEqual(talk, allBattle);
  assert.deepEqual(recordingEntries(videos.get('BV1iP411d7V5'), allBattle), allBattle);
  assert.deepEqual(talk.filter(e => e.source.type === 'screening-guide'), battle);
  assert.ok(talk.some(e => e.text === '为什么《战勇。》适合在直播间看'));
  assert.ok(!allBattle.some(e => ['看战勇第一话（这op翻译很厉害！）','第二季第十四话','OVA4'].includes(e.text)));
  assert.deepEqual(battle.slice(-4).map(p => p.text), ['放映 OVA 第4集','放映 OVA 第1集','放映 OVA 第2集','放映 OVA 第3集']);
  const [galaxy] = screeningEntries(videos.get('BV1wPxbzeEpw'), data.segments.filter(e => e.bvid === 'BV1wPxbzeEpw'));
  assert.deepEqual([galaxy.playback_bvid,galaxy.targets[0].p,galaxy.targets[0].seconds], ['BV1D4xbzmE3R',2,5689]);
  const allGalaxy = data.segments.filter(e => e.bvid === galaxy.bvid);
  assert.ok(recordingEntries(videos.get(galaxy.bvid), allGalaxy, 'talk').includes(galaxy));
  assert.ok(!allGalaxy.some(e => e.text === '加班全切银河特急，好看'));
  const movieVideo = videos.get('BV1B3411Y7fL');
  const allRevue = data.segments.filter(e => e.bvid === movieVideo.bvid);
  const revue = allRevue.find(e => e.text === '长颈鹿请有序进场，少女歌剧专场！！！');
  assert.ok(revue);
  assert.deepEqual(screeningEntries(movieVideo, allRevue), [revue]);
  assert.ok(recordingEntries(movieVideo, allRevue, 'talk').includes(revue));
  assert.ok(!allRevue.some(e => e.source.type === 'screening-guide'));
  assert.equal(movieVideo.screening_playback, undefined);
  assert.equal(findSubjects(data).find(s => s.id === 294135).segments.filter(e => e === revue).length, 1);
  const bid = 'BV1pEXQB2E3D';
  const [movie] = screeningEntries(videos.get(bid), data.segments.filter(e => e.bvid === bid));
  assert.deepEqual(movie.targets.map(t => [t.seconds,t.end_seconds]), [[232,4281]]);
  assert.equal(preferredPlaybackTarget(movie,true).p, 2);
  assert.equal(preferredPlaybackTarget(movie,true).seconds, 232);
});
test('compilations link to the reviewed edition', () => {
  const saiki = data.subjects.find(s => s.id === 181354);
  assert.deepEqual(saiki.collection_bvids, ['BV1eNtg6oECC']);
  assert.ok(data.segments.filter(e => e.bvid === 'BV19t8H6bEx5').every(e => e.subject_ids.includes(saiki.id)));
  assert.deepEqual(data.subjects.find(s => s.id === 470667).collection_bvids, ['BV1pKTw6aEJf']);
  assert.ok(!data.subjects.find(s => s.id === 975).collection_bvids?.includes('BV1pKTw6aEJf'));
  const invalid = structuredClone(data);
  invalid.subjects[0].collection_bvids = ['https://example.com'];
  assert.throws(() => validateCatalog(invalid), /无效合集视频/);
});

test('CSV keeps the reviewed works and coordinates for two different BanG Dream discussions', () => {
  const clips = data.segments.filter(e => e.bvid === 'BV1hZAvz3EKz' && e.source.type === 'archive-csv');
  const review = start => clips.find(e => e.targets[0].seconds === start);
  assert.deepEqual(review(8685).subject_ids, [428735]);
  assert.deepEqual(review(12920).subject_ids, [428735,454684]);
  assert.equal(review(12920).targets[0].end_seconds, 13862.7);
  assert.ok(!data.segments.some(e => e.bvid === 'BV1hZAvz3EKz' &&
    e.source.type === 'library-timeline' && e.text === review(12920).text));
});

test('screening cards use the same indexed edition and duration on both timelines', () => {
  const clips = data.segments.filter(e => e.source.type === 'screening-guide');
  const works = new Map(findSubjects(data).map(s => [s.id, s]));
  for (const clip of clips) {
    assert.equal(clip.subject_ids.length, 1);
    assert.ok(works.get(clip.subject_ids[0]).segments.includes(clip));
    assert.ok(clip.targets.every(t => t.end_seconds > t.seconds));
  }
  const editions = bid => clips.filter(e => e.bvid === bid).map(e => e.subject_ids[0]);
  assert.deepEqual([...new Set(editions('BV1rDAveiEGk'))], [100403, 132734, 231497]);
  assert.deepEqual(editions('BV1iP411d7V5').slice(-4), [69165, 48669, 48669, 69165]);
  assert.deepEqual([...new Set(editions('BV13r42187k7'))], [80864, 100501]);
  for (const video of data.videos.filter(v => v.screening_series)) {
    assert.ok(new Set(editions(video.bvid)).size > 1);
  }
  const bad = structuredClone(data);
  bad.segments.find(e => e.playback_bvid).targets[0].cid = 1;
  assert.throws(() => validateCatalog(bad), /无效视频时点/);
});
test('quarter filters use source quarter, including unspecified releases', () => {
  const result = findSubjects(data, '', 'all', 'recent', 'all', '202607');
  assert.ok(result.length > 0);
  assert.ok(result.every(s => s.quarter === '202607'));
  assert.ok(findSubjects(data, '', 'all', 'recent', 'all', '999999').length > 0);
  assert.equal(quarterLabel('999999'), '未定档');
});
test('fractional times and original part survive generated links', () => {
  assert.equal(videoUrl('BV19t8H6bEx5', 4, 261.2), 'https://www.bilibili.com/video/BV19t8H6bEx5/?p=4&t=261.2');
  assert.ok(videoUrl('BV19t8H6bEx5', 4, 261.2, 5).endsWith('t=256.2'));
});
test('invalid end time or invented CID is rejected', () => {
  const bad = structuredClone(data);
  bad.segments[0].targets[0].end_seconds = -1;
  assert.throws(() => validateCatalog(bad));
  const badCid = structuredClone(data);
  badCid.segments[0].targets[0].cid = 1;
  assert.throws(() => validateCatalog(badCid));
});
test('live action is separate from animation', () => assert.equal(subjectCategory({ type: 6 }), 'live'));

test('library pointers without a verified end display their start, not a fabricated duration', () => {
  assert.equal(segmentDuration({ targets: [{ p: 1, seconds: 1645 }] }), '起点 00:27:25');
  const pointers = data.segments.filter(e => e.source.type === 'library-timeline');
  assert.ok(pointers.length > 0);
  assert.ok(pointers.every(e => e.source.author && e.source.url));
});

test('cross-part card sums source durations and jumps only to its beginning', () => {
  const groups = data.segments.filter(e => e.cross_p);
  assert.equal(groups.filter(e => e.source.type === 'archive-csv').length, 4);
  const e = groups.find(e => e.bvid === 'BV1VS3j6PEic');
  assert.equal(e.text, '《梅比乌斯之尘》的真人秀少了点真实感');
  assert.deepEqual(e.targets.map(t => [t.p, t.seconds, t.end_seconds]), [[1, 4651.4, 4692.8], [2, 1.8, 49.2]]);
  assert.equal(segmentDuration(e), '1 分 29 秒（跨P）');
  assert.equal(segmentPlaybackTargets(e).length, 1);
  assert.deepEqual(preferredPlaybackTarget(e, true), e.targets[0]);
  const bad = structuredClone(data);
  bad.segments.find(s => s.id === e.id).targets[1].p = 1;
  assert.throws(() => validateCatalog(bad), /跨P/);
});

test('playback preference selects the reviewed variant without changing clip duration', () => {
  const e = data.segments.find(e => e.bvid === 'BV1zKHu61E6c');
  const jumps = segmentPlaybackTargets(e);
  assert.deepEqual(jumps.map(t => t.p), [1, 2]);
  assert.equal(jumps[0].seconds, jumps[1].seconds);
  assert.equal(preferredPlaybackTarget(e, true), jumps[1]);
  assert.equal(preferredPlaybackTarget({...e, playback_targets: [...jumps].reverse()}, false), jumps[0]);
  assert.equal(preferredPlaybackTarget({...e, playback_targets: [jumps[1]]}, false), jumps[1]);
  assert.equal(segmentDuration(e), segmentDuration({...e, playback_targets: []}));
  const bad = structuredClone(data);
  bad.segments.find(s => s.id === e.id).playback_targets[1].p = 99;
  assert.throws(() => validateCatalog(bad), /无效视频时点/);
});

test('screening uses the reviewed program classification and comment', () => {
  assert.equal(data.videos.find(v => v.bvid === 'BV1QyLN6rE5A').kind, 'screening');
  assert.ok(data.segments.filter(e => e.bvid === 'BV1QyLN6rE5A').every(e => e.text === '放映会'));
  assert.equal(data.videos.find(v => v.bvid === 'BV1pEXQB2E3D').kind, 'screening');
  const lookBack = data.segments.filter(e => e.bvid === 'BV1pEXQB2E3D');
  assert.equal(lookBack.length, 1);
  assert.equal(lookBack[0].text, '放映会');
  assert.deepEqual(lookBack[0].subject_ids, [480441]);
  assert.deepEqual(lookBack[0].targets.map(t => [t.p, t.seconds, t.end_seconds]), [[1, 232, 4281]]);
  assert.deepEqual(segmentPlaybackTargets(lookBack[0]).map(t => [t.p, t.seconds]), [[1, 232], [2, 232]]);
});

test('the full timeline includes discussion and brief mentions from screenings', () => {
  const charlotte = data.videos.find(v => v.bvid === 'BV1xeaazwEpQ');
  const charlotteClips = data.segments.filter(e => e.bvid === charlotte.bvid);
  const discussion = charlotteClips.find(e => e.text === '从两条学校线聊到《夏洛特》塞得太满的最终话');
  assert.ok(discussion);
  assert.deepEqual(recordingEntries(charlotte, charlotteClips), charlotteClips);
  assert.deepEqual(recordingEntries(charlotte, charlotteClips, 'screening'), charlotteClips.filter(e => e !== discussion));

  const girlishNumber = data.videos.find(v => v.bvid === 'BV1vyWP6wEpx');
  const legacyClips = data.segments.filter(e => e.bvid === girlishNumber.bvid);
  assert.deepEqual(recordingEntries(girlishNumber, legacyClips).map(e => e.text), [
    '放映会', '《Just Because!》快十周年了，每次重看都有新感觉',
    '接在《少女编号》后面，换《超自然9人组》追悬念',
  ]);
  assert.deepEqual(recordingEntries(girlishNumber, legacyClips, 'screening').map(e => e.text), ['放映会']);
});
