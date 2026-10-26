"""Offline behavioral tests for the 80--95c archive replay."""
import unittest
from datetime import time

from test_audit_polymarket_weather_95 import payload, Z
from audit_polymarket_weather_95 import replay
from backtest_weather_high_price import CHECKPOINTS, THRESHOLDS, aggregate, grid_point
from backtest_polymarket_weather_hybrid_threshold_grid import stats


def run(p, checkpoints=None, thresholds=None):
    return replay(p, Z, 300, checkpoint_times=checkpoints or [time(16)],
                  thresholds=thresholds or [80, 85, 90, 95], cutoff_clock=time(17))


class HighPriceTests(unittest.TestCase):
    def test_grid_and_independent_first_crossings(self):
        self.assertEqual((len(CHECKPOINTS), len(THRESHOLDS)), (85, 16))
        p = payload([(16, 0, .82), (16, 1, .86), (16, 2, .91), (16, 3, .955), (16, 4, .01)])
        rows = run(p)
        self.assertEqual([r['selected_price_cents'] for r in rows], [82, 86, 91, 95.5])
        self.assertEqual([r['entry_kind'] for r in rows], ['checkpoint', *['later_first_reach']*3])
        self.assertTrue(all(r['won'] == 'false' and r['stake_proxy_pnl_usd'] == -1 for r in rows))

    def test_above_threshold_uses_actual_price_and_winner_payout(self):
        rows = run(payload([(16, 0, .045)]))
        self.assertTrue(all(r['selected_bucket'] == 'b' for r in rows))
        self.assertAlmostEqual(rows[0]['stake_proxy_pnl_usd'], 1/.955 - 1, places=6)

    def test_gap_is_excluded_for_later_threshold_only(self):
        rows = run(payload([(16, 0, .82), (16, 20, .96)]))
        self.assertEqual([r['status'] for r in rows], ['signal', *['monitoring_panel_gap']*3])

    def test_cutoff_and_close_are_not_later_entries(self):
        p = payload([(16, 55, .7), (17, 0, .96)])
        rows = run(p, [time(16, 55), time(17)], [95])
        self.assertEqual([r['status'] for r in rows], ['no_signal_before_end', 'signal'])
        rows = run(payload([(16, 55, .7), (17, 0, .96)], closed=17), [time(16, 55), time(17)], [95])
        self.assertEqual([r['status'] for r in rows], ['no_signal_before_end', 'market_ended_before_checkpoint'])

    def test_no_signal_and_missing_are_distinct(self):
        p = payload([(17, 0, .7)])
        self.assertEqual(run(p, [time(17)], [95])[0]['status'], 'no_signal_before_end')
        p['histories']['b'] = []
        self.assertEqual(run(p, [time(17)], [95])[0]['status'], 'no_fresh_panel_at_checkpoint')

    def test_streaming_stats_match_existing_summary(self):
        rows = [run(payload([(16, 0, p)]), thresholds=[80])[0] for p in (.82, .03, .7)]
        actual = grid_point(('16:00', 80), aggregate(rows))
        for key, value in stats(rows).items():
            self.assertEqual(actual[key], value, key)
        self.assertEqual(actual['losses'], 1)


if __name__ == '__main__':
    unittest.main()
