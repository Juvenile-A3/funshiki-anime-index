import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  sortRecordings, compareSegmentStart, findSubjects, videoUrl, formatTime, normalize, escapeHtml,
  parseRoute, validateCatalog, findHomeSubjects, indexSubjects, paginate, CATALOG_PAGE_SIZE, subjectCategory, timelineContributors,
  findSegments, segmentTimeRange, totalDuration, episodeProgress, recordingDate, screeningSubjectIds, catalogFilters,
  indexWorkRelations, clipSeriesRepresentative,
} from '../site/domain.mjs';

const data = JSON.parse(await readFile(new URL('../data/catalog.json', import.meta.url), 'utf8'));

test('segment cards label estimated ranges without counting them toward total duration', () => {
  const clip = { bvid: 'a', targets: [{ p: 1, seconds: 50 }], estimated_end: { p: 1, seconds: 67 } };
  assert.deepEqual(segmentTimeRange(clip), { start: '00:00:50', end: '00:01:07（暂估）' });
  assert.deepEqual(segmentTimeRange({ ...clip, estimated_end: { p: 2, seconds: 0 } }), {
    start: 'P1 00:00:50', end: 'P2 00:00:00（暂估）',
  });
  assert.deepEqual(segmentTimeRange({ ...clip, targets: [{ p: 1, seconds: 50, end_seconds: 60 }] }), {
    start: '00:00:50', end: '00:01:00',
  });
  assert.equal(segmentTimeRange({ ...clip, estimated_end: undefined }).end, '');
  assert.deepEqual(totalDuration([clip]), { seconds: 0, incomplete: true, label: '至少 0 秒' });
});

test('clip series maximizes coverage within the clip, then catalog coverage, then binding order', () => {
  const catalog = new Map([1, 2, 3, 4, 5, 6].map(id => [id, {id}]));
  const relations = indexWorkRelations({
    1: { direct: [[2, '续集'], [2, '改编']], series: [1, 3, 99] },
    2: { direct: [[3, '前传']], series: [1, 4] },
    3: { series: [1, 2] },
  }, catalog);
  assert.deepEqual([...relations.get(1)], [2, 3]);
  assert.equal(clipSeriesRepresentative([1, 2, 3], relations), 2);
  assert.equal(clipSeriesRepresentative([3, 1], relations), 3);
  assert.equal(clipSeriesRepresentative([4, 2], relations), 2);
  assert.equal(clipSeriesRepresentative([1, 3, 4], relations), 1);
  assert.equal(clipSeriesRepresentative([1, 2, 5], relations), 2);
  assert.equal(clipSeriesRepresentative([4, 5], relations), null);
  const partial = indexWorkRelations({ 1: {series: [2, 5, 6]}, 2: {series: [1, 3]} }, catalog);
  assert.equal(clipSeriesRepresentative([1, 2, 3, 4], partial), 2);
  assert.equal(clipSeriesRepresentative([1, 1], relations), null);
});

test('screening headings require one substantial clip and exclude brief mentions', () => {
  const clip = (id, seconds, text = '放映会') => ({
    text, subject_ids: [id], targets: [{p: 1, seconds: 0, end_seconds: seconds}],
  });
  assert.deepEqual(screeningSubjectIds([
    clip(1, 180), clip(1, 100), clip(2, 600, '简短提及'), clip(3, undefined),
    clip(4, 181), clip(4, 1000), clip(5, 900),
  ]), [4, 5]);
  assert.deepEqual(screeningSubjectIds(data.segments.filter(e => e.bvid === 'BV1vyWP6wEpx')), [167434]);
});

test('segment search includes database slang and direct text, deduplicates shared works and excludes life topics',()=>{
  const c=homeData([[1,'202607',0],[2,'202607',0]]);
  c.subjects[0].search_aliases=['黑话测试'];
  c.segments=[{id:'a',kind:'indexed',text:'独有评语',subject_ids:[1,2],bvid:'video1',targets:[{p:1,seconds:30}]},
    {id:'b',kind:'life',text:'独有评语',subject_ids:[],bvid:'video2',targets:[{p:1,seconds:40}]}];
  assert.deepEqual(findSegments(c,'黑话测试').map(e=>e.id),['a']);
  assert.deepEqual(findSegments(c,'独有评语').map(e=>e.id),['a']);
  assert.deepEqual(findSegments(c,'黑话测试',new Set([3])),[]);
  assert.deepEqual(findSegments(c,''),[]);
  assert.deepEqual(findSegments(c,'黑话测试',null,new Set([1])),[]);
  assert.equal(findSubjects(c,'黑话测试')[0].id,1);
});
test('duration unions overlapping source spans and signals unknown ends',()=>{
  const entries=[{bvid:'a',targets:[{p:1,seconds:10,end_seconds:50},{p:2,seconds:0,end_seconds:20}],playback_targets:[{p:3,seconds:10,end_seconds:50}]},
    {bvid:'a',targets:[{p:1,seconds:20,end_seconds:60}]}, {bvid:'b',targets:[{p:1,seconds:0}]}];
  assert.deepEqual(totalDuration(entries),{seconds:70,incomplete:true,label:'至少 1 分 10 秒'});
});
test('episode progress uses the previous broadcast day, actual episodes and confirmed completion',()=>{
  const s={type:2,platform:'TV',air_date:'2026-07-02',airing:{episode_count:4,episodes:[
    {number:1,broadcast_date:'2026-07-02'},{number:2,broadcast_date:'2026-07-02'},
    {number:3,broadcast_date:'2026-07-02'},{number:4,broadcast_date:'2026-07-09'}]}};
  assert.equal(episodeProgress(s,{live_date:'2026-07-02'}),'预告');
  assert.equal(episodeProgress(s,{live_date:'2026-07-03'}),'#3');
  assert.equal(episodeProgress(s,{live_date:'2026-07-09'}),'#3');
  assert.equal(episodeProgress(s,{live_date:'2026-07-10'}),'完结');
  assert.equal(episodeProgress({...s,airing:{episode_count:12,episodes:s.airing.episodes}},{live_date:'2026-07-17'}),'#4');
  assert.equal(episodeProgress(s,{published_date:'2026-07-10'}),'#3');
  assert.equal(episodeProgress(s,{published_date:'2026-07-11'}),'完结');
  assert.equal(episodeProgress(s,{live_date:'2026-07-09',published_date:'2026-07-10'}),'#3');
  assert.equal(recordingDate({live_date:'2026-07-02',published_date:'2026-07-03'}),'2026-07-02');
});

test('undated anime without broadcast evidence show a preview badge', () => {
  const recording = {live_date:'2026-11-07'};
  const film = {type:2,platform:'剧场版',air_date:null};
  const series = {type:2,platform:'TV',air_date:null};
  assert.equal(episodeProgress(film, recording), '预告');
  assert.equal(episodeProgress({...film,air_date:'2026-11-06'}, recording), '完结');
  assert.equal(episodeProgress(series, recording), '预告');
  assert.equal(episodeProgress({...series,airing:{episodes:[
    {number:1,broadcast_date:'2026-11-06'},
  ]}}, recording), '#1');
  assert.equal(episodeProgress({...series,air_date:'2026-10-01'}, recording), '');
});

test('pagination covers every result once and clamps empty or invalid pages', () => {
  const items = Array.from({ length: 264 }, (_, i) => i);
  const pages = Array.from({ length: 5 }, (_, i) => paginate(items, i + 1));
  assert.deepEqual(pages.flatMap(p => p.items), items);
  assert.equal(pages[0].items.length, 60);
  assert.equal(pages[4].items.length, 24);
  for (const columns of [5, 3, 2]) assert.equal(CATALOG_PAGE_SIZE % columns, 0);
  assert.equal(paginate(items, 999).page, 5);
  assert.equal(paginate(items, -1).page, 1);
  assert.equal(paginate(items, 'bad').page, 1);
  assert.deepEqual(paginate([], 2).items, []);
});

test('work search preserves aliases and counts but leaves clip text to clip search', () => {
  const catalog = homeData([[1, '202610', 1], [2, '202610', 1]]);
  catalog.subjects[0].aliases = ['旧 名'];
  catalog.segments.push({ subject_ids: [1, 2], kind: 'indexed', bvid: 'video2', text: '共享片段' });
  catalog.segments.push({ subject_ids: [1], kind: 'life', bvid: 'video1', text: '不应检索' });
  assert.equal(indexSubjects(catalog), indexSubjects(catalog));
  assert.deepEqual(findSubjects(catalog, '旧名').map(s => s.id), [1]);
  assert.equal(findSubjects(catalog, '共享片段').length, 0);
  assert.equal(findSubjects(catalog, '不应检索').length, 0);
  assert.equal(indexSubjects(catalog)[0].segments.length, 2);
});

function homeData(records) {
  return {
    subjects: records.map(([id, quarter, , type = 2]) => ({
      id, quarter, type, platform: type === 2 ? 'TV' : '', name: `Work${id}`, original_name: '', aliases: [],
    })),
    videos: records.flatMap(([id,,count]) => Array.from({length:count},(_,i)=>({ bvid: i ? `video${id}-${i}` : `video${id}`, published_date: `2026-10-${String(id).padStart(2, '0')}` }))),
    segments: records.flatMap(([id, , count]) => Array.from({ length: count }, (_, i) => ({
      subject_ids: [id], kind: 'indexed', bvid: i ? `video${id}-${i}` : `video${id}`,
    }))),
  };
}

test('all works sort by distinct recording mentions even when a less-discussed work is newer', () => {
  const catalog = homeData([[1, '201610', 4], [2, '201607', 1]]);
  assert.deepEqual(findHomeSubjects(catalog, {quickFilter: 'all'}).map(s => s.id), [1, 2]);
  assert.deepEqual(findHomeSubjects(catalog, { quickFilter: 'all', query: 'Work2' }).map(s => s.id), [2]);
});

test('mention ranking deduplicates recordings then uses non-screening union duration and latest date', () => {
  const c = homeData([[1,'202610',1],[2,'202610',1],[3,'202610',1],[4,'202610',1],[5,'202610',1]]);
  c.videos = [
    {bvid:'old',kind:'talk',live_date:'2026-10-01'},
    {bvid:'new',kind:'talk',live_date:'2026-10-02'},
    {bvid:'screen',kind:'screening',live_date:'2026-10-03'},
  ];
  const clip = (id,bvid,start,end) => ({subject_ids:[id],bvid,kind:'indexed',targets:[{p:1,seconds:start,end_seconds:end}]});
  c.segments = [
    ...Array.from({length:5},()=>clip(1,'new',0,20)), // Five clips still only one mention / 20 seconds.
    clip(2,'old',0,30),clip(2,'new',0,30),
    clip(3,'old',0,50),clip(3,'screen',0,10000), // Screening counts as a recording, not duration.
    clip(4,'old',0,100),clip(4,'old',50,150), // Overlaps count once.
    clip(5,'new',0,150),
  ];
  assert.deepEqual(findHomeSubjects(c,{quickFilter:'all'}).map(s=>s.id),[2,3,5,4,1]);
  const indexed = indexSubjects(c);
  assert.equal(indexed[0].mentionCount,1);
  assert.equal(indexed[2].discussionSeconds,50);
  assert.equal(indexed[3].discussionSeconds,150);
});

test('time machine uses the tenth anniversary of completed editions, newest release first', () => {
  const catalog = homeData([[1,'201610',1],[2,'201610',3,4],[3,'201607',9,1],[4,'999999',10],[5,'201610',8]]);
  const dates = ['2016-10-20', '2016-10-19', '2016-07', null, '2016-10'];
  catalog.subjects.forEach((s, i) => { s.air_date = dates[i]; });
  catalog.subjects[0].airing = {confirmed_end: '2017-03-23'};
  catalog.segments[0].text = 'old editorial heading';
  const options = {quickFilter: 'time-machine', now: new Date('2026-10-19T12:00:00+08:00'),
    timeMachine: {completed: [2, 3, 5]}};
  assert.deepEqual(findHomeSubjects(catalog, options).map(s => s.id), [2, 3]);
  assert.deepEqual(findHomeSubjects(catalog, {...options, category: 'game', quarter: '201610'}).map(s => s.id), [2]);
  assert.deepEqual(findHomeSubjects(catalog, {...options, now: new Date('2026-10-31T12:00:00+08:00')}).map(s => s.id), [1, 2, 5, 3]);
});

test('time machine checks completion and only ignores the reviewed anime tie-in clips', () => {
  const catalog = homeData([[1,'201601',1,1],[2,'201601',1,1],[3,'201601',1,4],[4,'201601',1,4],
    [5,'201601',1],[6,'202401',0],[7,'201601',1],[8,'201601',1],[9,'201601',1]]);
  catalog.subjects.forEach(s => { s.air_date = s.id === 6 ? '2024-01-01' : '2016-01-01'; });
  catalog.subjects[4].airing = {confirmed_end: '2016-04-01'};
  catalog.subjects[6].airing = {episode_count: 1, episodes: [{number: 1, broadcast_date: '2016-01-01'}]};
  catalog.subjects[7].airing = {episode_count: 2, episodes: [
    {number: 1, broadcast_date: '2016-01-01'}, {number: 1, broadcast_date: '2016-01-01'},
  ]};
  catalog.subjects[8].airing = {end: '2016-02-01'};
  const [tied, independent] = catalog.segments;
  Object.assign(tied, {id: 'tie-in', subject_ids: [1, 2, 6]});
  independent.id = 'actual-retrospective';
  const options = {quickFilter: 'time-machine', now: new Date('2026-12-11T12:00:00+08:00'), timeMachine: {
    completed: [1, 2, 3, 4], ongoing: [3, 5], context_only: {
      1: [{anime: 6, segments: ['tie-in']}], 2: [{anime: 6, segments: ['tie-in']}],
    },
  }};
  assert.deepEqual(new Set(findHomeSubjects(catalog, options).map(s => s.id)), new Set([2, 4, 7]));
  assert.deepEqual(new Set(findHomeSubjects(catalog, {...options, now: new Date('2034-01-01T12:00:00+08:00')}).map(s => s.id)), new Set([1, 2, 4, 7]));
  assert.ok(findHomeSubjects(catalog, {quickFilter: 'all'}).some(s => s.id === 1));
});

test('equal mention counts and durations put the latest discussion first before name order', () => {
  const catalog=homeData([[1,'202607',2],[2,'202607',2],[3,'202607',1]]);
  catalog.subjects[0].name='A'; catalog.subjects[1].name='Z';
  assert.deepEqual(findHomeSubjects(catalog,{quickFilter:'all'}).map(s=>s.id),[2,1,3]);
});

test('satellite uses release dates across media and verified announcements without dates', () => {
  const catalog = homeData([
    [1, '999999', 4], [2, '202701', 3], [3, '202610', 6, 4],
    [4, '202610', 5, 1], [5, '999999', 8, 4], [6, null, 2],
  ]);
  const dates = [null, '2027-01-01', '2026-10-20', '2026-10-19', null, null];
  catalog.subjects.forEach((s, i) => { s.air_date = dates[i]; });
  catalog.subjects[4].upcoming = true;
  catalog.videos.forEach(v => { v.published_date = '2024-01-01'; });
  const options = { quickFilter: 'all', now: new Date('2026-10-19T12:00:00+08:00') };
  assert.deepEqual(findHomeSubjects(catalog, { ...options, quarter: '999999' }).map(s => s.id), [5, 1, 6]);
  assert.deepEqual(findHomeSubjects(catalog, { ...options, quickFilter: 'satellite' }).map(s => s.id), [3, 2, 5]);
  assert.deepEqual(findHomeSubjects(catalog, {
    ...options, quickFilter: 'satellite', quarter: '999999', category: 'game',
  }).map(s => s.id), [5]);
});

test('recent requires ten deduplicated minutes only for works in a single recording within 90 days', () => {
  const catalog = homeData([[1,'202610',1],[2,'202610',1],[3,'202610',2],[4,'202610',2]]);
  catalog.videos.find(v => v.bvid === 'video4-1').published_date = '2026-09-12';
  const [short, exact, first, second, recent, old] = catalog.segments;
  short.targets = [{p: 1, seconds: 0, end_seconds: 400}];
  catalog.segments.push({...short, targets: [{p: 1, seconds: 300, end_seconds: 599.999}]});
  exact.targets = [{p: 1, seconds: 0, end_seconds: 300}, {p: 2, seconds: 0, end_seconds: 300}];
  for (const clip of [first, second, recent]) clip.targets = [{p: 1, seconds: 0, end_seconds: 5}];
  old.targets = [{p: 1, seconds: 0, end_seconds: 900}];
  const now = new Date('2026-12-11T12:00:00+08:00');
  const results = findHomeSubjects(catalog, {now});
  assert.deepEqual(results.map(s => [s.id, s.recent.mentionCount, s.recent.discussionSeconds]),
    [[3, 2, 10], [2, 1, 600]]);
  assert.deepEqual(findHomeSubjects(catalog, {now, quickFilter: 'all'}).map(s => s.id).sort(), [1, 2, 3, 4]);
});

test('recent ranks the last 90 days by recording count, latest discussion, then deduplicated duration', () => {
  const catalog = homeData([[1,'201001',1,4],[2,'202701',1,1],[3,'202610',1],[4,'202610',1],[5,'202610',1]]);
  catalog.subjects[1].air_date = '2027-01-01';
  catalog.subjects[2].airing = {long_running: true};
  catalog.videos = [
    {bvid:'too-old',live_date:'2026-09-12',published_date:'2026-09-13'},
    {bvid:'first',published_date:'2026-09-13'},
    {bvid:'middle',live_date:'2026-11-15'},
    {bvid:'today',live_date:'2026-12-11'},
    {bvid:'tomorrow',live_date:'2026-12-12'},
    {bvid:'screening',kind:'screening',live_date:'2026-12-11'},
  ];
  const clip = (id, bvid, start, end, source) => ({subject_ids: [id], bvid, source,
    kind: 'indexed', targets: [{p: 1, seconds: start, end_seconds: end}]});
  catalog.segments = [
    clip(1,'first',0,10), clip(1,'middle',0,20),
    clip(2,'today',0,500), clip(2,'today',250,750),
    clip(3,'middle',0,800), clip(3,'today',0,500,{type:'screening-guide'}),
    clip(4,'today',0,600), clip(4,'too-old',0,500), clip(4,'tomorrow',0,500),
    clip(5,'screening',0,1000),
  ];
  const now = new Date('2026-12-10T16:30:00Z');
  const results = findHomeSubjects(catalog, {now});
  assert.deepEqual(results.map(s => s.id), [1, 2, 4, 3]);
  assert.deepEqual(results[1].recent, {mentionCount: 1, latest: '2026-12-11', discussionSeconds: 750});
  assert.deepEqual(findHomeSubjects(catalog, {now, quickFilter: 'current', category: 'game'}).map(s => s.id), [1]);
  assert.equal(findHomeSubjects(catalog, {now, quickFilter: 'all'}).find(s => s.id === 4).mentionCount, 3);
});

test('recent puts the last 30 days first and skips pure OP/ED recordings', () => {
  const catalog = homeData([[1,'202610',1],[2,'202610',1],[3,'202610',1],[4,'202610',1],[5,'202610',1]]);
  catalog.videos = [
    {bvid:'october',kind:'talk',live_date:'2026-10-10'},
    {bvid:'previous',kind:'talk',live_date:'2026-11-11'},
    {bvid:'cutoff',kind:'talk',live_date:'2026-11-12'},
    {bvid:'songs',kind:'op_ed',live_date:'2026-12-04'},
    {bvid:'mixed',kind:'op_ed',also:['talk'],live_date:'2026-12-05'},
  ];
  const clip = (id, bvid) => ({subject_ids: [id], bvid, kind: 'indexed',
    targets: [{p: 1, seconds: 0, end_seconds: 600}]});
  catalog.segments = [
    clip(1,'october'), clip(1,'previous'), clip(2,'cutoff'), clip(3,'songs'),
    clip(4,'mixed'), clip(5,'previous'), clip(5,'songs'),
  ];
  const now = new Date('2026-12-11T12:00:00+08:00');
  const results = findHomeSubjects(catalog, {now});
  assert.deepEqual(results.map(s => s.id), [4, 2, 1, 5]);
  assert.deepEqual(results[3].recent, {mentionCount: 1, latest: '2026-11-11', discussionSeconds: 600});
});

test('book filter combines manga and novels', () => {
  assert.equal(subjectCategory({type:1,platform:'漫画'}),'book');
  assert.equal(subjectCategory({type:1,platform:'小说'}),'book');
});

test('optional child filters count distinct works, order populated subtypes and group releases by season', () => {
  const subjects = [
    {id: 1, type: 4, game_genres: ['Galgame', '音游', 'Galgame'], air_date: '2025-08-03'},
    {id: 2, type: 4, game_genres: ['Galgame'], air_date: '2025-09-01'},
    {id: 3, type: 4, quarter: '999999'},
    {id: 4, type: 4, quarter: '202507'},
    {id: 5, type: 1, platform: '漫画', air_date: '2023-01-01'},
  ];
  const filter = choices => catalogFilters(subjects, {category: 'game', ...choices});
  assert.deepEqual(Object.fromEntries(filter({}).subtypes), {'Galgame': 2, '其他': 2, '音游': 1});
  assert.deepEqual(filter({}).years, ['2025', 'undated']);
  assert.equal(filter({}).subjects.length, 4);
  assert.deepEqual(filter({year: '2025'}).subjects.map(s => s.id), [1, 2, 4]);
  assert.deepEqual(filter({year: '2025'}).seasonsByYear.get('2025'), ['07']);
  assert.deepEqual(filter({subtype: 'Galgame', year: '2025', season: '07'}).subjects.map(s => s.id), [1, 2]);
  assert.equal(filter({subtype: 'Galgame／视觉小说'}).subtype, 'Galgame');
  assert.deepEqual(filter({year: 'undated', season: '07'}).subjects.map(s => s.id), [3]);
  assert.equal(filter({category: 'book', subtype: 'Galgame'}).subtype, 'all');
});

test('catalog filters keep a known subtype and date when the current section has no matching works', () => {
  const recent = [{id: 1, type: 1, platform: '漫画', air_date: '2026-01-01'}];
  const novel = {id: 2, type: 1, platform: '小说', air_date: '2025-10-01'};
  const all = [...recent, novel];
  const requested = {category: 'book', subtype: '小说', year: '2025', season: '10'};
  const filters = catalogFilters(recent, requested, all);
  assert.equal(filters.subtype, '小说');
  assert.equal(filters.year, '2025');
  assert.equal(filters.season, '10');
  assert.deepEqual(filters.subjects, []);
  assert.deepEqual(catalogFilters(all, filters).subjects, [novel]);
});

test('game facets group detailed tags and reserve Other for games with no other facet', () => {
  const taggedGames = [
    ['Galgame', 'ADV', 'MUG'], ['FTG', 'AAVG'], ['AVG'], ['RPG', 'ARPG', '手游'],
    ['RTS', 'SIM'], ['CCG'], ['手游'], ['Android'], ['ADV', 'MUG'],
    ['ACT', '休闲'], ['RPG', 'Roguelike'], ['MUG', 'EDU', '手游'], ['ADV', '手游'],
  ].map((game_genres, id) => ({id: id + 1, type: 4, game_genres}));
  const filter = subtype => catalogFilters(taggedGames, {category: 'game', subtype});
  const ids = subtype => filter(subtype).subjects.map(s => s.id);
  assert.deepEqual(ids('动作/冒险'), [2, 3, 10, 13]);
  assert.equal(filter('FTG').subtype, '动作/冒险');
  assert.equal(filter('动作与冒险').subtype, '动作/冒险');
  assert.equal(filter('动作冒险').subtype, '动作/冒险');
  assert.equal(filter('角色扮演').subtype, 'RPG');
  assert.equal(filter('策略与模拟').subtype, '策略/模拟');
  assert.equal(filter('策略模拟').subtype, '策略/模拟');
  assert.equal(filter('其他游戏').subtype, '其他');
  assert.deepEqual(ids('RPG'), [4, 11]);
  assert.deepEqual(ids('策略/模拟'), [5]);
  assert.deepEqual(ids('音游'), [1, 9, 12]);
  assert.deepEqual(ids('其他'), [6, 8]);
  assert.deepEqual(ids('手游'), [4, 7, 12, 13]);
});

test('game search recognizes exact Bangumi genre tags and the Chinese category', () => {
  const catalog = homeData([[1, '202607', 1], [2, '202607', 1]]);
  Object.assign(catalog.subjects[0], {type: 4, game_genres: ['FTG']});
  Object.assign(catalog.subjects[1], {type: 4, game_genres: ['AAVG']});
  assert.deepEqual(findSubjects(catalog, 'FTG').map(s => s.id), [1]);
  for (const query of ['动作/冒险', '动作冒险', '动作与冒险']) {
    assert.deepEqual(new Set(findSubjects(catalog, query).map(s => s.id)), new Set([1, 2]));
  }
});

test('recent date filters use each work’s release quarter, including legacy links', () => {
  const catalog = homeData([[1, '202607', 1], [2, '202610', 1]]);
  for (const segment of catalog.segments) segment.targets = [{p: 1, seconds: 0, end_seconds: 600}];
  const [continuing, autumn] = catalog.subjects;
  continuing.air_date = '2026-08-03';
  continuing.airing = {quarters: ['202607', '202610', '202704']};
  const now = new Date(2026, 9, 19);
  const options = {quickFilter: 'recent', now};
  const recent = findHomeSubjects(catalog, options);
  assert.deepEqual(recent.map(s => s.id).sort(), [1, 2]);
  const autumnFilter = catalogFilters(recent, {year: '2026', season: '10'});
  assert.deepEqual(autumnFilter.years, ['2026']);
  assert.deepEqual(autumnFilter.seasonsByYear.get('2026'), ['07', '10']);
  assert.deepEqual(autumnFilter.subjects.map(s => s.id), [autumn.id]);
  const unavailable = catalogFilters(recent, {year: '2027', season: '04'});
  assert.equal(unavailable.year, '2027');
  assert.equal(unavailable.season, '04');
  assert.deepEqual(unavailable.subjects, []);
  assert.deepEqual(findHomeSubjects(catalog, {...options, quarter: '202610'}).map(s => s.id), [2]);
  assert.deepEqual(findHomeSubjects(catalog, {...options, quarter: '202704'}), []);
});

test('each calendar season covers exactly three release months', () => {
  const subjects = Array.from({length: 12}, (_, i) => ({
    id: i + 1, air_date: `2026-${String(i + 1).padStart(2, '0')}-01`,
  }));
  for (const [season, ids] of [['01', [1, 2, 3]], ['04', [4, 5, 6]], ['07', [7, 8, 9]], ['10', [10, 11, 12]]]) {
    const filtered = catalogFilters(subjects, {year: '2026', season});
    assert.deepEqual(filtered.subjects.map(s => s.id), ids);
  }
});

test('contributor credits rank distinct adopted recordings, not number of segments', () => {
  const source=(author,id,extra={})=>({type:'library-timeline',author,entry_id:id,...extra});
  const catalog={videos:[{bvid:'five',kind:'screening'}],segments:[...Array.from({length:5},(_,i)=>({bvid:'one',source:source('甲',String(i))})),{bvid:'two',source:source('乙','a')},{bvid:'three',source:source('乙','b')},{bvid:'four',source:{type:'archive-csv',author:'档案'}},{bvid:'five',source:source('档案','c',{selection:'user-confirmed-screening'})}]};
  assert.deepEqual(timelineContributors(catalog),[{name:'乙',count:2},{name:'甲',count:1}]);
});

test('published catalog is valid and searchable by source title', () => {
  assert.equal(validateCatalog(data), true);
  const first = data.subjects[0];
  assert.ok(findSubjects(data, first.name).some(s => s.id === first.id));
});

test('search normalizes fullwidth letters and punctuation', () => {
  assert.equal(normalize('ＡＢＣ！ Δ'), 'abcδ');
  assert.equal(findSubjects(data, '完全不存在的番名').length, 0);
});

test('video links preserve part and seconds and clamp pre-roll', () => {
  assert.equal(videoUrl('BV1v6MN6fE3f', 2, 1405),
    'https://www.bilibili.com/video/BV1v6MN6fE3f/?p=2&t=1405');
  assert.ok(videoUrl('BV1v6MN6fE3f', 1, 2, 5).endsWith('t=0'));
  assert.equal(videoUrl('javascript:alert(1)', 1, 5), null);
});

test('invalid associations and duplicate clips are rejected', () => {
  const bad = structuredClone(data);
  bad.segments[0].subject_ids = [999999999];
  assert.throws(() => validateCatalog(bad), /无效关联/);
  const dup = structuredClone(data);
  dup.segments.push(dup.segments[0]);
  assert.throws(() => validateCatalog(dup), /重复时点/);
});

test('untrusted text is escaped before HTML rendering', () =>
  assert.equal(escapeHtml('<img src=x onerror="a()">'),
    '&lt;img src=x onerror=&quot;a()&quot;&gt;'));

test('hash routing supports Pages subdirectories and queries', () => {
  assert.equal(parseRoute('#/anime/535669').id, '535669');
  assert.equal(parseRoute('#/anime/535669?from=home').params.get('from'), 'home');
  assert.equal(parseRoute('').page, 'home');
  assert.equal(formatTime(1405), '00:23:25');
});
test('recordings use live date first, newest first, with stable ties and undated entries last', () => {
  const rows = [
    { id: 'aug22', live_date: '2026-08-22', published_date: '2026-08-23' },
    { id: 'undated' },
    { id: 'aug25-live', live_date: '2026-08-25', published_date: '2026-08-20' },
    { id: 'aug25-upload', published_date: '2026-08-25' },
  ];
  assert.deepEqual(sortRecordings(rows).map(v => v.id), ['aug25-live', 'aug25-upload', 'aug22', 'undated']);
  assert.equal(rows[0].id, 'aug22');
});

test('recording clips follow the original starting part and timestamp, not alternate playback', () => {
  const rows = [
    { id: 'p2-later', targets: [{ p: 2, seconds: 70 }] },
    { id: 'p3-first', targets: [{ p: 3, seconds: 1 }] },
    { id: 'p1-cross', cross_p: true, targets: [{ p: 1, seconds: 1700 }, { p: 2, seconds: 0, end_seconds: 120 }] },
    { id: 'p2-earlier', targets: [{ p: 2, seconds: 5 }], playback_targets: [{ p: 3, seconds: 1200 }] },
  ];
  assert.deepEqual(rows.sort(compareSegmentStart).map(e => e.id), ['p1-cross', 'p2-earlier', 'p2-later', 'p3-first']);
});
