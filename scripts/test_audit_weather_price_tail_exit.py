import unittest

from audit_weather_price_tail_exit import audit_day, gaps, intersect, intervals
from test_weather_price_bands import fixture, DAY, START


class TailAuditTests(unittest.TestCase):
    def test_coverage_counts_elapsed_seconds_including_tail(self):
        self.assertEqual(intervals([(0, .5), (60, .5), (500, .5)], 0, 1000), [(0, 360), (500, 800)])
        self.assertEqual(gaps([(0, 360), (500, 800)], 0, 1000), [(360, 500), (800, 1000)])
        self.assertEqual(intersect([(0, 360), (500, 800)], [(60, 600)]), [(60, 360), (500, 600)])

    def test_first_entry_only_and_actual_jump_stop_price(self):
        p = fixture([(0, .8), (60, .955), (120, .435), (180, .97)], stop=300)
        audit, rows = audit_day(p, DAY)
        r = next(r for r in rows if r['threshold_cents'] == 95)
        self.assertIsNone(audit['exclusion'])
        self.assertEqual(r['entry_price'], .955)
        self.assertEqual(r['entry_ts'], START + 60)
        self.assertEqual(r['stop_60_observed_price'], .435)
        self.assertEqual(r['stop_50_observed_price'], .435)
        self.assertTrue(r['strict_entry_eligible'])
        self.assertTrue(r['stop_60_path_eligible'])

    def test_failed_initial_panel_cannot_be_replaced_by_later_threshold(self):
        p = fixture([])
        p['histories'] = {'a': [dict(t=START, p=.95), dict(t=START+120, p=.96)],
                          'b': [dict(t=START+60, p=.05), dict(t=START+120, p=.04)]}
        _, rows = audit_day(p, DAY)
        r = next(r for r in rows if r['threshold_cents'] == 95)
        self.assertEqual(r['entry_ts'], START)
        self.assertFalse(r['first_touch_panel_fresh'])
        self.assertFalse(r['strict_entry_eligible'])

    def test_monitoring_gap_is_unknown_even_if_stop_later_appears(self):
        _, rows = audit_day(fixture([(0, .95), (700, .4)], stop=1000), DAY)
        r = next(r for r in rows if r['threshold_cents'] == 95)
        self.assertTrue(r['stop_50_observed'])
        self.assertEqual(r['stop_50_monitor_gap_seconds'], 400)
        self.assertFalse(r['stop_50_path_eligible'])

    def test_no_stop_observation_with_missing_tail_is_not_safe_hold(self):
        _, rows = audit_day(fixture([(0, .95), (60, .96)], stop=1000), DAY)
        r = next(r for r in rows if r['threshold_cents'] == 95)
        self.assertFalse(r['stop_50_observed'])
        self.assertFalse(r['stop_50_path_eligible'])
        self.assertEqual(r['post_entry_token_gap_seconds'], 640)

    def test_initial_grace_is_separate_from_literal_open_coverage(self):
        _, rows = audit_day(fixture([(60, .8), (120, .95)], stop=400), DAY)
        r = next(r for r in rows if r['threshold_cents'] == 95)
        self.assertFalse(r['strict_entry_eligible'])
        self.assertTrue(r['opening_grace_entry_eligible'])
        self.assertEqual(r['pre_entry_panel_gap_seconds'], 60)

    def test_100_is_not_an_entry_and_close_is_exclusive(self):
        _, rows = audit_day(fixture([(0, 1), (60, .95)], stop=120), DAY)
        self.assertTrue(all(r['status'] == 'first_observed_at_100_no_entry' for r in rows))
        _, rows = audit_day(fixture([(0, .5), (120, .95)], stop=120), DAY)
        self.assertTrue(all(r['status'] == 'no_observed_threshold' for r in rows))

    def test_actual_close_and_unique_winner_are_required(self):
        p = fixture([(0, .95)])
        p['event']['endDate'] = p['event'].pop('closedTime')
        a, rows = audit_day(p, DAY)
        self.assertEqual(a['exclusion'], 'invalid_actual_closed_time')
        self.assertFalse(rows)
        p = fixture([(0, .95)])
        p['metadata'][0]['is_winner'] = 'true'
        a, _ = audit_day(p, DAY)
        self.assertEqual(a['exclusion'], 'no_unique_final_winner')

    def test_invalid_prices_and_conflicting_timestamps_are_excluded(self):
        for price in (float('nan'), 1.01, True):
            p = fixture([(0, .95)])
            p['histories']['a'][0]['p'] = price
            self.assertEqual(audit_day(p, DAY)[0]['exclusion'], 'invalid_price_points')
        p = fixture([(0, .95)])
        p['histories']['a'].append(dict(t=START, p=.96))
        self.assertEqual(audit_day(p, DAY)[0]['exclusion'], 'conflicting_same_timestamp_prices')


if __name__ == '__main__':
    unittest.main()
