import unittest

from backtest_qingdao_entry_stability_90_98 import aggregate, common_dates, decision


def features(complete=True, minimum=50):
    return {w: dict(complete=complete, worst_rank=2, min_price_cents=minimum) for w in (60,120,180)}


def base(day='2026-05-01', threshold=90, winner=True, price=.93):
    return dict(market_date=day, threshold_cents=threshold, reason=None,
                stake_proxy_pnl_usd=int(winner)/price-1, entry_price=price,
                token='selected', final_winner=winner)


class EntryGridTests(unittest.TestCase):
    def test_common_dates_require_every_entry_and_window(self):
        fs = {(q,day): features() for q in (90,98) for day in ('a','b','c')}
        fs[98,'b'][180]['complete'] = False
        del fs[90,'c']
        self.assertEqual(common_dates(fs,(90,98)),{'a'})

    def test_rejected_first_signal_is_skipped_without_later_reentry(self):
        r = base(winner=False)
        d = decision(r,features(minimum=34),dict(id='floor45_60m',minutes=60,rank=None,floor=45),{r['market_date']})
        self.assertEqual(d['status'],'skip_filter')
        self.assertEqual(d['stake_proxy_pnl_usd'],0)
        self.assertEqual(d['baseline_proxy_pnl_usd'],-1)
        self.assertIsNone(d['exit_price'])
        self.assertEqual(d['token'],'selected')

    def test_unknown_history_is_not_zero_or_successfully_filtered(self):
        r = base()
        d = decision(r,features(complete=False),dict(id='top2_60m',minutes=60,rank=2,floor=None),set())
        self.assertEqual(d['status'],'excluded')
        self.assertIsNone(d['stake_proxy_pnl_usd'])
        self.assertEqual(d['reasons'],'unknown_history')

    def test_proxy_uses_actual_overshoot_and_same_threshold_baseline(self):
        rule = dict(id='floor45_60m',minutes=60,rank=None,floor=45)
        a,b = base(),base(day='2026-05-02',winner=False)
        ds = [decision(a,features(),rule,{a['market_date'],b['market_date']}),
              decision(b,features(minimum=20),rule,{a['market_date'],b['market_date']})]
        result = aggregate(rule,90,ds,a['stake_proxy_pnl_usd']-1,2)
        self.assertAlmostEqual(result['total_stake_proxy_pnl_usd'],1/.93-1)
        self.assertAlmostEqual(result['delta_vs_baseline'],1)
        self.assertAlmostEqual(result['mean_trade_proxy_usd'],1/.93-1)
        self.assertEqual(result['avoided_losers'],1)
        self.assertEqual(result['exact_threshold_observations'],0)


if __name__ == '__main__':
    unittest.main()
