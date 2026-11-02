import unittest

from backtest_qingdao_entry_stability import history_features, failure_reasons, rules

ENTRY = 10800


def histories():
    return {key:[dict(t=t,p=p) for t in range(0,ENTRY+1,60)] for key,p in [('a',.5),('b',.25),('c',.25)]}


class EntryStabilityTests(unittest.TestCase):
    def test_complete_windows_and_strictly_past_samples(self):
        h=histories()
        h['a'][-1]['p']=.92
        m=history_features(h,'a',ENTRY,.92,0)
        for minutes in (60,120,180):
            self.assertTrue(m[minutes]['complete'])
            self.assertEqual(m[minutes]['min_price_cents'],50)
            self.assertEqual(m[minutes]['max_price_cents'],50)
            self.assertAlmostEqual(m[minutes]['entry_rise_5m_cents'],42)

    def test_future_changes_cannot_change_features(self):
        h=histories()
        expected=history_features(h,'a',ENTRY,.92,0)
        h['a'].extend([dict(t=ENTRY+1,p=.01),dict(t=ENTRY+60,p=.99)])
        self.assertEqual(history_features(h,'a',ENTRY,.92,0),expected)

    def test_ties_use_worst_rank(self):
        h=histories()
        h['b']=[dict(t=t,p=.5) for t in range(0,ENTRY+1,60)]
        h['c']=[dict(t=t,p=.5) for t in range(0,ENTRY+1,60)]
        m=history_features(h,'a',ENTRY,.92,0)
        self.assertEqual(m[60]['worst_rank'],3)
        self.assertEqual(m[60]['top2_fraction'],0)

    def test_missing_panel_is_unknown_not_filter_failure(self):
        h=histories();h['c']=[]
        m=history_features(h,'a',ENTRY,.92,0)
        r=dict(minutes=60,rank=3,floor=45)
        self.assertEqual(failure_reasons(m,r),['unknown_history'])

    def test_old_quote_cannot_be_replaced_by_future_price(self):
        h=histories();h['c']=[dict(t=0,p=.25),dict(t=ENTRY,p=.25)]
        m=history_features(h,'a',ENTRY,.92,0)
        self.assertFalse(m[60]['complete'])

    def test_rank_can_pass_while_low_price_and_whipsaw_fail(self):
        h=histories()
        for key in ('b','c'):
            h[key]=[dict(t=t,p=.1) for t in range(0,ENTRY+1,60)]
        h['a']=[dict(t=t,p=.8 if t<ENTRY-1200 else .35) for t in range(0,ENTRY+1,60)]
        m=history_features(h,'a',ENTRY,.92,0)
        self.assertFalse(failure_reasons(m,dict(minutes=60,rank=2,floor=None)))
        self.assertIn('price_below_floor',failure_reasons(m,dict(minutes=60,rank=2,floor=45)))
        self.assertIn('prior_price_whipsaw',failure_reasons(m,dict(minutes=60,rank=2,floor=None,max_drawdown=20)))

    def test_history_before_market_open_is_unknown(self):
        self.assertFalse(history_features(histories(),'a',ENTRY,.92,ENTRY-1000)[60]['complete'])

    def test_price_floor_is_inclusive_and_entry_does_not_repair_history(self):
        h=histories();h['a']=[dict(t=t,p=.45) for t in range(0,ENTRY+1,60)]
        m=history_features(h,'a',ENTRY,.92,0)
        self.assertEqual(failure_reasons(m,dict(minutes=60,rank=3,floor=45)),[])
        h['a'][-2]['p']=.44
        self.assertIn('price_below_floor',failure_reasons(history_features(h,'a',ENTRY,.92,0),dict(minutes=60,rank=3,floor=45)))

    def test_combo_rules_and_entry_surge(self):
        r=next(r for r in rules() if r['id']=='top3_floor45_120m_dd20_rise20')
        m=history_features(histories(),'a',ENTRY,.92,0)
        self.assertEqual(failure_reasons(m,r),['entry_price_surge'])
        self.assertEqual(len(rules()),36)
        self.assertEqual(len({r['id'] for r in rules()}),36)


if __name__=='__main__':
    unittest.main()
