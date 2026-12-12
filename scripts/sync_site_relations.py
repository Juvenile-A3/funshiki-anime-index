"""Sync direct relations and the nodes of each Bangumi series graph independently."""
import argparse
import json
import re
from urllib.error import HTTPError
from concurrent.futures import ThreadPoolExecutor, as_completed

from sync_site_assets import ASSETS, ROOT, download


SNAPSHOT = ASSETS / 'relations.json'


class UnavailableSeries(ValueError):
    pass


def direct_relations(raw, sid, catalog_ids):
    rows = json.loads(raw)
    if not isinstance(rows, list):
        raise ValueError('Invalid subject relations')
    pairs = []
    for row in rows:
        target, label = row['id'], row['relation']
        if type(target) is not int or not isinstance(label, str) or not label.strip():
            raise ValueError('Invalid related subject')
        if target != sid and target in catalog_ids and [target, label] not in pairs:
            pairs.append([target, label])
    return pairs


def series_members(raw, sid, catalog_ids):
    html = raw.decode('utf-8')
    marker = re.search(r'\bvar\s+SUBJECT_SERIES_GRAPH\s*=\s*', html)
    if not marker:
        if '数据库中没有查询您所指定的条目' in html:
            raise UnavailableSeries('Bangumi does not expose this series graph')
        raise ValueError('Missing Bangumi series graph')
    graph, _ = json.JSONDecoder().raw_decode(html[marker.end():])
    if graph['current_id'] != f'subject_{sid}' or not isinstance(graph['nodes'], list):
        raise ValueError('Unexpected Bangumi series graph')
    members = []
    for node in graph['nodes']:
        target = node['subject_id']
        if type(target) is not int or type(node['auxiliary']) is not bool:
            raise ValueError('Invalid series node')
        if not node['auxiliary'] and target != sid and target in catalog_ids and target not in members:
            members.append(target)
    return members


def catalog_relations(previous, ids):
    """Filter cached targets too, including snapshots reused after a failed refresh."""
    entries = {}
    for sid in sorted(ids):
        entry = dict(previous.get(str(sid), {}))
        if 'direct' in entry:
            entry['direct'] = [[target, label] for target, label in entry['direct'] if target in ids]
        if 'series' in entry:
            entry['series'] = [target for target in entry['series'] if target in ids]
        entries[str(sid)] = entry
    return entries


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--allow-stale', action='store_true')
    parser.add_argument('--missing-only', action='store_true', help='retry missing sources for the same catalog')
    args = parser.parse_args()
    subjects = json.loads((ROOT / 'data/catalog.json').read_text(encoding='utf-8'))['subjects']
    ids = {s['id'] for s in subjects}
    previous = json.loads(SNAPSHOT.read_text(encoding='utf-8')) if SNAPSHOT.exists() else {}
    entries = catalog_relations(previous, ids)
    retry_missing = args.missing_only and entries.keys() == previous.keys()
    failures = 0
    with ThreadPoolExecutor(max_workers=4) as pool:
        jobs = {}
        for sid in sorted(ids):
            sources = (
                ('direct', f'https://api.bgm.tv/v0/subjects/{sid}/subjects', direct_relations),
                ('series', f'https://bgm.tv/subject/{sid}/relations/graph', series_members),
            )
            for key, url, parse in sources:
                if retry_missing and key in entries[str(sid)]:
                    continue
                jobs[pool.submit(download, url)] = sid, key, parse
        for future in as_completed(jobs):
            sid, key, parse = jobs[future]
            entry = entries[str(sid)]
            try:
                entry[key] = parse(future.result(), sid, ids)
                if key in entry.get('unavailable', []):
                    entry['unavailable'].remove(key)
                    if not entry['unavailable']:
                        del entry['unavailable']
            except Exception as error:
                fallback = key in entry
                if isinstance(error, UnavailableSeries) or isinstance(error, HTTPError) and error.code == 404:
                    if not fallback and key not in entry.get('unavailable', []):
                        entry.setdefault('unavailable', []).append(key)
                        entry['unavailable'].sort()
                    continue
                failures += int(not (args.allow_stale and fallback))
                print(f'{sid} {key}: {error} (cached={fallback})', flush=True)
    tmp = SNAPSHOT.with_suffix('.tmp')
    tmp.write_text(json.dumps(entries, ensure_ascii=False, separators=(',', ':')) + '\n', encoding='utf-8')
    tmp.replace(SNAPSHOT)
    print(f'Checked {len(jobs)} sources for {len(entries)} subjects; {failures} unresolved failures.')
    return int(bool(failures))


if __name__ == '__main__':
    raise SystemExit(main())
