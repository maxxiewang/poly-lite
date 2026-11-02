import unittest

from audit_weather_price_tail_exit import audit_day
from backtest_weather_tail_exit import aggregate, trade_row
from test_weather_price_bands import fixture, DAY


def row(points, stop=None, winner='a', close=300):
    audit, candidates = audit_day(fixture(points, winner=winner, stop=close), DAY, stops=(40, 50, 55, 60))
    return trade_row(audit, next(r for r in candidates if r['threshold_cents'] == 95), 95, stop)


class TailExitTests(unittest.TestCase):
    def test_40_cent_stop_ignores_45_and_uses_later_actual_low(self):
        result = row([(0, .96), (60, .45), (120, .135), (180, .99)], stop=40)
        self.assertEqual(result['exit_price'], .135)
        self.assertTrue(result['stopped_final_winner'])
        self.assertAlmostEqual(result['stake_proxy_pnl_usd'], .135/.96-1)

    def test_40_boundary_is_inclusive(self):
        result = row([(0, .96), (60, .4001), (120, .4)], stop=40)
        self.assertEqual(result['exit_price'], .4)

    def test_40_waiting_requires_coverage_after_the_60_exit(self):
        points = [(0, .96), (60, .59), (700, .3)]
        self.assertEqual(row(points, stop=60, close=1000)['status'], 'trade')
        self.assertEqual(row(points, stop=40, close=1000)['reason'], 'held_token_monitoring_gap')

    def test_hold_fixed_dollar_winner_and_loser(self):
        winner = row([(0, .96)])
        self.assertAlmostEqual(winner['stake_proxy_pnl_usd'], 1 / .96 - 1)
        self.assertEqual(row([(0, .96)], winner='b')['stake_proxy_pnl_usd'], -1)

    def test_jump_fills_at_observed_price_not_stop_threshold(self):
        result = row([(0, .96), (60, .435)], stop=55)
        self.assertEqual(result['exit_kind'], 'stop')
        self.assertEqual(result['exit_price'], .435)
        self.assertAlmostEqual(result['stake_proxy_pnl_usd'], .435 / .96 - 1)

    def test_stopped_winner_is_sacrificed_and_loser_is_saved(self):
        win = row([(0, .96), (60, .5)], stop=55)
        lose = row([(0, .96), (60, .5)], stop=55, winner='b')
        self.assertTrue(win['stopped_final_winner'])
        self.assertLess(win['delta_vs_hold_usd'], 0)
        self.assertTrue(lose['stopped_final_loser'])
        self.assertGreater(lose['delta_vs_hold_usd'], 0)

    def test_first_stop_is_final_no_reentry_after_rebound(self):
        result = row([(0, .96), (60, .5), (120, .98), (180, .1)], stop=55)
        self.assertEqual(result['exit_price'], .5)

    def test_missing_monitor_path_excluded_not_zero_pnl(self):
        result = row([(0, .96), (700, .4)], stop=55, close=1000)
        self.assertEqual(result['reason'], 'held_token_monitoring_gap')
        self.assertIsNone(result['stake_proxy_pnl_usd'])

    def test_tail_needed_for_no_stop_but_not_for_hold(self):
        self.assertEqual(row([(0, .96)], stop=55, close=1000)['status'], 'excluded')
        self.assertEqual(row([(0, .96)], close=1000)['status'], 'trade')

    def test_gaps_after_exit_do_not_invalidate_an_already_completed_stop(self):
        self.assertEqual(row([(0, .96), (60, .5)], stop=55, close=1000)['status'], 'trade')

    def test_unobserved_entry_not_called_no_trade(self):
        result = row([(0, .5)], close=300)
        self.assertEqual(result['status'], 'excluded')
        self.assertEqual(result['reason'], 'no_observed_threshold')

    def test_100_is_not_bought_and_actual_close_is_exclusive(self):
        self.assertEqual(row([(0, 1)])['reason'], 'first_observed_at_100_no_entry')
        self.assertEqual(row([(0, .96), (300, .1)], stop=55)['exit_kind'], 'settlement')

    def test_original_initial_gap_is_retained_and_labelled(self):
        result = row([(60, .96)])
        self.assertEqual(result['status'], 'trade')
        self.assertEqual(result['pre_entry_panel_gap_seconds'], 60)

    def test_aggregate_uses_simple_fixed_stakes_and_records_drawdown(self):
        lose = row([(0, .96)], winner='b')
        win = row([(0, .96)])
        win['market_date'] = '2026-09-02'
        result = aggregate([lose, win], 95, None)
        self.assertAlmostEqual(result['total_stake_proxy_pnl_usd'], -1 + 1/.96 - 1)
        self.assertEqual(result['max_cumulative_proxy_drawdown_usd'], 1)


if __name__ == '__main__':
    unittest.main()
