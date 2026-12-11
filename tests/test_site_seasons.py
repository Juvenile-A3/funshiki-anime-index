import json
import sys
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
from sync_site_seasons import broadcast_profile, broadcast_day, fetch_episodes, sync_broadcasts


class BroadcastTests(unittest.TestCase):
    policy = {'long_running_episode_threshold': 50, 'long_running_month_threshold': 15}

    def test_episode_numbers_keep_same_day_batch_and_overnight_broadcast(self):
        meta = dict(id=1, type=2, platform='TV', date='2026-07-02', total_episodes=13)
        p = broadcast_profile(meta, {'data': [
            {'sort':1,'airdate':'2026-07-02'}, {'sort':2,'airdate':'2026-07-02'},
            {'sort':3,'airdate':'2026-07-03T01:30:00+09:00'},
            {'sort':4,'airdate':'2026-07-09'}]}, self.policy)
        self.assertEqual([e['number'] for e in p['episodes']], [1,2,3,4])
        self.assertEqual(p['episodes'][2]['broadcast_date'], '2026-07-02')
        self.assertIsNone(p['confirmed_end'])
        self.assertEqual(broadcast_day('2026-07-03T19:30:00+09:00'),'2026-07-03')

    def test_continuation_and_hiatus_follow_actual_episode_dates(self):
        meta = dict(id=1, type=2, platform='TV', date='2026-01-03', total_episodes=12)
        p = broadcast_profile(meta, {'data': [{'airdate':'2026-01-03'}, {'airdate':'2026-07-01'}]}, self.policy)
        self.assertEqual(p['quarters'], ['202601', '202607'])
        self.assertFalse(p['long_running'])

    def test_month_only_schedule_does_not_invent_a_day(self):
        meta = dict(id=1, type=2, platform='TV', date='2026-10-01', total_episodes=26)
        p = broadcast_profile(meta, {'data': [{'airdate':'2027-04'}]}, self.policy)
        self.assertEqual(p['quarters'], ['202610', '202704'])
        self.assertEqual(p['end'], '2027-04')

    def test_non_padded_episode_dates_and_invalid_dates(self):
        meta = dict(id=1, type=2, platform='TV', date='2015-01-12')
        p = broadcast_profile(meta, {'data': [
            {'sort': 1, 'airdate': '2015-1 -18\u200b'}, {'sort': 2, 'airdate': '2015-02-30'},
        ]}, self.policy)
        self.assertEqual(p['episodes'], [{'number': 1, 'broadcast_date': '2015-01-18'}])

    def test_unknown_end_does_not_project_weekly_episodes(self):
        meta = dict(id=1, type=2, platform='TV', date='2026-01-03', total_episodes=26)
        p = broadcast_profile(meta, {'data': []}, self.policy)
        self.assertEqual(p['quarters'], ['202601'])
        self.assertEqual(p['basis'], 'premiere_only')
        meta['total_episodes'] = 54
        self.assertFalse(broadcast_profile(meta, {}, self.policy)['long_running'])

    def test_long_running_requires_both_strict_thresholds(self):
        for count, end, expected in [
            (50, '2027-05-01', False),
            (51, '2027-01-31', False),
            (51, '2027-04-30', False),
            (51, '2027-05-01', True),
            (51, '2027-04', False),
            (51, '2027-05', True),
        ]:
            with self.subTest(count=count, end=end):
                meta = dict(id=1, type=2, platform='TV', date='2026-01-31', eps=count)
                profile = broadcast_profile(meta, {'data': [{'airdate': end}]}, self.policy)
                self.assertEqual(profile['long_running'], expected)

    def test_incremental_sync_reclassifies_cached_broadcasts(self):
        manifest = {'subjects': {'1': {
            'metadata': dict(type=2, platform='TV', air_date='2026-02-01'),
            'airing': dict(start='2026-02-01', end='2027-01-24', episode_count=51, long_running=True),
        }}}
        with TemporaryDirectory() as directory:
            root = Path(directory)
            (root / 'config').mkdir()
            (root / 'config/season-policy.json').write_text(json.dumps(self.policy), encoding='utf-8')
            self.assertEqual(sync_broadcasts(manifest, root, self.fail, incremental=True), [])
        self.assertFalse(manifest['subjects']['1']['airing']['long_running'])

    def test_fetch_episodes_reads_past_the_first_100(self):
        def download(url):
            offset = int(url.rsplit('=', 1)[1])
            rows = [{'sort': n} for n in range(offset + 1, min(offset + 100, 102) + 1)]
            return json.dumps(dict(offset=offset, total=102, data=rows))

        self.assertEqual(fetch_episodes(1, download)['data'][-3:], [{'sort': 100}, {'sort': 101}, {'sort': 102}])

    def test_regular_episode_count_excludes_special_entries(self):
        meta = dict(id=1, type=2, platform='TV', date='2026-10-01', eps=12, total_episodes=15)
        p = broadcast_profile(meta, {'total': 12, 'data': []}, self.policy)
        self.assertEqual(p['episode_count'], 12)


if __name__ == '__main__':
    unittest.main()
