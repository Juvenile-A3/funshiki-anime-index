"""Sync Bangumi broadcast dates for episode badges and seasonal filters."""
import argparse
import json
import re
from calendar import monthrange
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import date, datetime, timezone, timedelta


def broadcast_end(meta):
    values = []
    for field in meta.get('infobox', []):
        if field.get('key') not in ('播放结束', '放送结束'):
            continue
        raw = field.get('value')
        if not isinstance(raw, str):
            return None
        matches = re.findall(r'(\d{4})\s*[年/.-]\s*(\d{1,2})\s*[月/.-]\s*(\d{1,2})\s*日?', raw)
        try:
            dates = {date(*map(int, parts)).isoformat() for parts in matches}
        except ValueError:
            return None
        if len(dates) != 1:
            return None
        values.extend(dates)
    return values[0] if len(set(values)) == 1 and values[0] >= meta['date'] else None


def quarter(value):
    d = date.fromisoformat(value + '-01' if len(value) == 7 else value)
    return f'{d.year}{(d.month - 1) // 3 * 3 + 1:02}'


def broadcast_day(value):
    if not isinstance(value, str):
        return None
    value = value.strip(' \t\r\n\u200b\ufeff')
    try:
        if 'T' in value:
            stamp = datetime.fromisoformat(value)
            return (stamp.date() - timedelta(days=stamp.hour < 6)).isoformat()
        parts = re.fullmatch(r'(\d{4})\s*-\s*(\d{1,2})(?:\s*-\s*(\d{1,2}))?', value)
        if parts:
            year, month, day = parts.groups()
            normalized = date(int(year), int(month), int(day) if day else 1).isoformat()
            return normalized if day else normalized[:7]
    except ValueError:
        pass
    return None


def is_long_running(start, end, episode_count, policy):
    if not end or episode_count <= policy['long_running_episode_threshold']:
        return False
    start = date.fromisoformat(start)
    years, month_index = divmod(start.month - 1 + policy['long_running_month_threshold'], 12)
    year, month = start.year + years, month_index + 1
    threshold = date(year, month, min(start.day, monthrange(year, month)[1]))
    # A month-only date proves the span only if every day in that month qualifies.
    earliest_end = date.fromisoformat(end + '-01' if len(end) == 7 else end)
    return earliest_end > threshold


def broadcast_profile(meta, episodes, policy):
    start = meta.get('date')
    if meta.get('type') != 2 or meta.get('platform') not in ('TV', 'WEB') or not start:
        return None
    date.fromisoformat(start)
    dates = set()
    schedule = []
    for e in episodes.get('data', []):
        if e.get('type', 0) != 0:
            continue
        # Bangumi dates are broadcast-day labels. Actual timestamps before 06:00
        # remain part of the previous night.
        day = broadcast_day(e.get('airdate'))
        if day is None:
            continue
        if day >= start:
            dates.add(day)
        number = e.get('sort') or e.get('ep')
        if number:
            schedule.append(dict(number=number, broadcast_date=day))
    end = broadcast_end(meta)
    quarters = {quarter(start), *(quarter(d) for d in dates)}
    if end and not dates:
        first, last = date.fromisoformat(start), date.fromisoformat(end)
        q = first.year * 4 + (first.month - 1) // 3
        while q <= last.year * 4 + (last.month - 1) // 3:
            quarters.add(f'{q // 4}{q % 4 * 3 + 1:02}')
            q += 1
    count = max(meta.get('eps') or 0, episodes.get('total', meta.get('total_episodes')) or 0)
    latest = end or max(dates, default=None)
    return dict(start=start, end=latest, confirmed_end=end,
                quarters=sorted(quarters), episode_dates=sorted(dates), episodes=schedule,
                long_running=is_long_running(start, latest, count, policy), episode_count=count,
                basis='episode_airdates' if dates else 'broadcast_end' if end else 'premiere_only',
                source_url=f'https://bgm.tv/subject/{meta["id"]}/ep')


def fetch_episodes(sid, download):
    episodes = []
    while True:
        offset = len(episodes)
        url = f'https://api.bgm.tv/v0/episodes?subject_id={sid}&type=0&limit=100&offset={offset}'
        page = json.loads(download(url))
        end = offset + len(page['data'])
        if page['offset'] != offset or end > page['total'] or (end == offset and end < page['total']):
            raise ValueError(f'{sid}: 分集资料分页不完整')
        episodes.extend(page['data'])
        if end == page['total']:
            return dict(total=page['total'], data=episodes)


def read_cache(path):
    try:
        saved = json.loads(path.read_bytes())
        return saved if isinstance(saved, dict) else {}
    except (FileNotFoundError, ValueError):
        return {}


def sync_broadcasts(manifest, root, download, *, refresh=False, incremental=False):
    today = date.today().isoformat()
    policy = json.loads((root / 'config/season-policy.json').read_text(encoding='utf8'))
    pending = {}
    for sid, saved in manifest['subjects'].items():
        meta = saved['metadata']
        if meta['type'] != 2 or meta['platform'] not in ('TV', 'WEB') or not meta.get('air_date'):
            saved.pop('airing', None)
            continue
        airing = saved.get('airing') or {}
        compatible = airing.get('start') == meta['air_date']
        end = airing.get('end')
        count = airing.get('episode_count', 0)
        if compatible:
            airing['long_running'] = is_long_running(airing['start'], end, count, policy)
        else:
            saved.pop('airing', None)
        known_dates = {e['number'] for e in airing.get('episodes', [])
                       if re.fullmatch(r'\d{4}-\d{2}-\d{2}', e['broadcast_date'])}
        complete = bool(end and end < today and 0 < count <= len(known_dates))
        if not incremental or not compatible or (refresh and not complete):
            pending[sid] = saved
    if not pending:
        return []

    cache = root / 'data/library/site-airing'
    cache.mkdir(parents=True, exist_ok=True)

    def fetch(sid, saved):
        current = saved['metadata']
        detail_path = cache / f'{sid}-detail.json'
        meta = read_cache(detail_path) if not refresh else {}
        cached_start = meta.get('date')
        raw = None
        matching = (str(meta.get('id')) == sid and cached_start == current['air_date']
                    and meta.get('type') == current['type'] and meta.get('platform') == current['platform'])
        if not matching:
            raw = download(f'https://api.bgm.tv/v0/subjects/{sid}')
            meta = json.loads(raw)
            if str(meta.get('id')) != sid or meta.get('date') != current['air_date']:
                raise ValueError(f'{sid}: 播出日期与作品快照不一致，请先刷新作品资料')
            if meta.get('type') != current['type'] or meta.get('platform') != current['platform']:
                raise ValueError(f'{sid}: 作品类型与作品快照不一致，请先刷新作品资料')
        path = cache / f'{sid}.json'
        episodes = read_cache(path) if not refresh and cached_start in (None, meta['date']) else {}
        data = episodes.get('data')
        if not isinstance(data, list) or episodes.get('total') != len(data):
            episodes = fetch_episodes(sid, download)
            path.write_text(json.dumps(episodes, ensure_ascii=False), encoding='utf8')
        if raw is not None:
            detail_path.write_bytes(raw)
        return broadcast_profile(meta, episodes, policy)

    failures = []
    with ThreadPoolExecutor(max_workers=4) as pool:
        futures = {pool.submit(fetch, sid, saved): sid for sid, saved in pending.items()}
        for n, future in enumerate(as_completed(futures), 1):
            sid = futures[future]
            try:
                pending[sid]['airing'] = future.result()
            except Exception as exc:
                failures.append(dict(id=sid, error=str(exc), fallback=bool(pending[sid].get('airing'))))
                print(f'Broadcast dates failed {sid}: {exc}', flush=True)
            if n % 40 == 0 or n == len(futures):
                print(f'Broadcast dates {n}/{len(futures)}; failures {len(failures)}', flush=True)
    return failures


def write_broadcast_report(root, manifest, failures):
    report = dict(checked_at=datetime.now(timezone.utc).isoformat(), failures=failures,
                  profiles={sid: s['airing'] for sid, s in manifest['subjects'].items() if s.get('airing')})
    output = root / 'output/site-seasons'
    output.mkdir(parents=True, exist_ok=True)
    (output / 'report.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n', encoding='utf8')


def main():
    from sync_site_assets import ROOT, MANIFEST, download, save_manifest

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--refresh', action='store_true')
    args = parser.parse_args()
    manifest = json.loads(MANIFEST.read_text(encoding='utf8'))
    failures = sync_broadcasts(manifest, ROOT, download, refresh=args.refresh)
    save_manifest(manifest)
    write_broadcast_report(ROOT, manifest, failures)
    if failures:
        raise SystemExit('播出资料未全部同步，请查看 output/site-seasons/report.json')


if __name__ == '__main__':
    main()
