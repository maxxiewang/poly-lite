import unittest

import analyze_btc_15m_fallback_only as study
import backtest_polymarket_crypto_15m_final_minute_rearm_replacement as rearm


class FallbackStudyTests(unittest.TestCase):
    def setUp(self):
        self.event = dict(asset='BTC', event_slug='test', event_title='test',
                          window_start_utc='2026-01-01T00:00:00+00:00',
                          window_end_utc='2026-01-01T00:15:00+00:00',
                          up_token_id='u', down_token_id='d', winning_outcome='Up',
                          status='ready', fees_enabled='true')
        self.start = int(study.dt(self.event['window_start_utc']).timestamp())

    def replay(self, up, down):
        histories = {('BTC', 'test', token): [(self.start + sec, p) for sec, p in points]
                     for token, points in [('u', up), ('d', down)]}
        return rearm.rearm_final_touch(self.event, histories, 60, 90)

    def test_already_high_does_not_buy(self):
        self.assertEqual(self.replay([(840, .8), (870, .9)], [(840, .2), (870, .1)])['status'], 'never_reached_threshold')

    def test_rearm_and_first_signal_only(self):
        row = self.replay([(840, .8), (850, .5), (860, .65), (880, .3)],
                          [(840, .2), (850, .5), (860, .35), (880, .7)])
        self.assertEqual(row['selected_outcome'], 'Up')
        self.assertEqual(row['entry_mode'], 'rearmed_up_cross')
        self.assertEqual(row['observed_trigger_price_cents'], 65)
        self.assertEqual(row['assumed_entry_price_cents'], 60)

    def test_end_excluded_and_missing_not_loss(self):
        self.assertEqual(self.replay([(840, .5), (900, .7)], [(840, .5), (900, .3)])['status'], 'never_reached_threshold')
        self.assertEqual(self.replay([], [(840, .5)])['status'], 'missing_fresh_price')

    def test_equal_ticket_and_market_grouped_drawdown(self):
        rows = [dict(net_pnl_cents=-60, threshold_cents=60, window_end_utc='a', won='false', observed_trigger_price_cents=60),
                dict(net_pnl_cents=40, threshold_cents=60, window_end_utc='a', won='true', observed_trigger_price_cents=70),
                dict(net_pnl_cents=35, threshold_cents=65, window_end_utc='b', won='true', observed_trigger_price_cents=65)]
        result = study.metrics(rows, 2)
        self.assertAlmostEqual(result['net_usd'], -1 + 2/3 + 35/65)
        self.assertAlmostEqual(result['settlement_max_drawdown_usd'], 1/3)
        self.assertEqual(result['observed_above_cap'], 1)
        self.assertIsNone(study.metrics([], 60)['win_rate'])


if __name__ == '__main__':
    unittest.main()
