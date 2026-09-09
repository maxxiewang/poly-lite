"""Offline checks for chronological minute gates and one-entry policies."""
import unittest
from datetime import datetime, timezone

import numpy as np

from backtest_polymarket_crypto_15m_dynamic import minute_candidate, replay_market, select_entries


class DynamicReplayTests(unittest.TestCase):
    def setUp(self):
        self.start = 1783698300
        self.event = dict(asset='BTC', event_slug='test', event_title='test',
                          window_start_utc=datetime.fromtimestamp(self.start, timezone.utc).isoformat(),
                          window_end_utc=datetime.fromtimestamp(self.start + 900, timezone.utc).isoformat(),
                          up_token_id='up', down_token_id='down', winning_outcome='Up',
                          fees_enabled='true', status='ready')

    def history(self, points):
        return {('BTC', 'test', token): [(self.start + t, p if token == 'up' else 1-p)
                                       for t, p in points] for token in ('up', 'down')}

    def test_waits_within_minute_and_only_enters_once(self):
        h = self.history([(590, .60), (630, .76), (655, .60), (690, .80)])
        row = replay_market(self.event, h, [75, 75, 75, 75, 75])
        self.assertEqual(row['signal_elapsed_minutes'], 10.5)
        self.assertEqual(row['assumed_entry_price_cents'], 75)

    def test_skipped_minute_retries_at_new_threshold(self):
        h = self.history([(590, .72), (650, .73), (670, .78)])
        self.assertIsNone(minute_candidate(self.event, h, 10, 70))
        row = replay_market(self.event, h, [70, 75, 75, 75, 75])
        self.assertEqual(row['takeover_minute'], 11)
        self.assertEqual(row['assumed_entry_price_cents'], 75)

    def test_old_threshold_does_not_apply_in_next_minute(self):
        h = self.history([(590, .60), (650, .65), (670, .72), (700, .82)])
        row = replay_market(self.event, h, [70, 80, 80, 80, 80])
        self.assertEqual(row['assumed_entry_price_cents'], 80)
        self.assertEqual(row['signal_elapsed_minutes'], round(700/60, 4))

    def test_lowering_threshold_below_current_price_does_not_create_fill(self):
        h = self.history([(590, .70), (650, .72), (670, .76)])
        self.assertIsNone(replay_market(self.event, h, [80, 65, 65, 65, 65]))

    def test_exact_minute_belongs_to_new_gate(self):
        h = self.history([(590, .60), (660, .76)])
        self.assertIsNone(minute_candidate(self.event, h, 10, 75))
        self.assertIsNone(minute_candidate(self.event, h, 11, 75))

    def test_close_and_post_close_points_cannot_trigger(self):
        h = self.history([(830, .60), (900, .76), (910, .90)])
        self.assertIsNone(minute_candidate(self.event, h, 14, 75))

    def test_stale_gate_is_not_eligible(self):
        self.assertIsNone(minute_candidate(self.event, self.history([(500, .60), (620, .80)]), 10, 75))

    def test_settlement_label_does_not_choose_direction_or_time(self):
        h = self.history([(590, .60), (630, .80)])
        a = replay_market(self.event, h, [75]*5)
        b = replay_market({**self.event, 'winning_outcome': 'Down'}, h, [75]*5)
        self.assertEqual((a['selected_outcome'], a['signal_time_utc']),
                         (b['selected_outcome'], b['signal_time_utc']))
        self.assertNotEqual(a['won'], b['won'])

    def test_vectorized_policy_selects_first_valid_stage(self):
        v = np.zeros((10, 3), dtype=bool)
        v[0, 0] = v[3, 0] = v[3, 1] = True
        self.assertEqual(select_entries(v, [0, 1, 0, 0, 0]).tolist(), [0, 3, -1])


if __name__ == '__main__':
    unittest.main()
