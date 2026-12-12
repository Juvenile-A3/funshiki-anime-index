import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
from sync_site_relations import UnavailableSeries, catalog_relations, direct_relations, series_members


class RelationTests(unittest.TestCase):
    def test_cached_edges_follow_the_current_catalog(self):
        old = {'1': {'direct': [[2, '前传'], [3, '续集']], 'series': [2, 3]}, '2': {'series': [1]}}
        self.assertEqual(catalog_relations(old, {1, 3}),
                         {'1': {'direct': [[3, '续集']], 'series': [3]}, '3': {}})

    def test_unavailable_public_graph_is_distinct_from_invalid_html(self):
        with self.assertRaises(UnavailableSeries):
            series_members('数据库中没有查询您所指定的条目'.encode('utf8'), 11, {11})
        with self.assertRaisesRegex(ValueError, 'Missing Bangumi series graph'):
            series_members(b'<html>temporarily unavailable</html>', 11, {11})

    def test_direct_labels_keep_direction_and_exact_catalog_id(self):
        rows = [dict(id=id_, relation=label) for id_, label in
                [(10, '其他'), (12, '前传'), (12, '前传'), (13, '续集'), (99, '番外')]]
        self.assertEqual(direct_relations(json.dumps(rows), 10, {10, 12, 13}),
                         [[12, '前传'], [13, '续集']])

    def test_graph_members_survive_missing_intermediate_and_exclude_auxiliaries(self):
        graph = dict(current_id='subject_10', nodes=[
            dict(subject_id=id_, auxiliary=aux) for id_, aux in
            [(10, False), (99, False), (13, False), (14, True), (13, False)]])
        raw = f'<script>var SUBJECT_SERIES_GRAPH = {json.dumps(graph)};</script>'.encode()
        self.assertEqual(series_members(raw, 10, {10, 13, 14}), [13])
        with self.assertRaises(ValueError):
            series_members(raw, 11, {10, 13})
        with self.assertRaises(ValueError):
            series_members(b'<html>Unavailable</html>', 10, {10, 13})
