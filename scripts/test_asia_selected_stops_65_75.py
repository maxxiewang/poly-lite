import unittest

from backtest_asia_selected_stops_65_75 import exit_path,policy_row,summarize

CITY=dict(id=49,name_cn='青岛',timezone='Asia/Shanghai')


def source(winner):
    return dict(status='buy_hold',stake_proxy_pnl_usd=str(int(winner)/.95-1),market_date='2026-09-01',
                threshold_cents='90',reason='',in_common_cohort='True',entry_ts='0',entry_local='1970-01-01T08:00:00+08:00',
                entry_price='.95',token='a',bucket='20°C',final_winner=str(winner))


class SelectedStopTests(unittest.TestCase):
    def test_threshold_is_inclusive_and_real_jump_price_is_used(self):
        points=[(0,.95),(60,.75001),(120,.75),(180,.41)]
        a=exit_path(points,0,240,75);b=exit_path(points,0,240,65)
        self.assertEqual(a['observed_stop_ts'],120);self.assertEqual(a['observed_stop_price'],.75)
        self.assertEqual(b['observed_stop_price'],.41)
        row=policy_row(source(False),CITY,'stop65',240,b)
        self.assertAlmostEqual(row['stake_proxy_pnl_usd'],.41/.95-1)

    def test_gap_before_low_is_unknown_not_zero(self):
        path=exit_path([(0,.95),(700,.4)],0,900,75)
        self.assertEqual(path['monitor_gap_seconds'],400)
        row=policy_row(source(False),CITY,'stop75',900,path)
        self.assertTrue(row['stop_observed']);self.assertEqual(row['status'],'excluded')
        self.assertIsNone(row['stake_proxy_pnl_usd'])

    def test_300_second_boundary_and_gap_after_stop(self):
        path=exit_path([(0,.95),(300,.7)],0,10000,75)
        self.assertTrue(path['path_eligible'])
        self.assertEqual(path['monitor_gap_seconds'],0)

    def test_no_stop_requires_tail_but_hold_does_not(self):
        points=[(0,.95),(60,.96)]
        path=exit_path(points,0,1000,75)
        self.assertFalse(path['path_eligible'])
        self.assertEqual(policy_row(source(True),CITY,'hold',1000)['status'],'trade')
        self.assertEqual(policy_row(source(True),CITY,'stop75',1000,path)['status'],'excluded')

    def test_closed_time_quote_is_excluded(self):
        path=exit_path([(0,.95),(60,.96),(120,0)],0,120,65)
        self.assertFalse(path['stop_observed']);self.assertTrue(path['path_eligible'])

    def test_saved_loss_and_false_stop_cost_reconcile(self):
        path=exit_path([(0,.95),(60,.6),(120,.99)],0,180,75)
        winner=policy_row(source(True),CITY,'stop75',180,path)
        loser=policy_row(source(False),CITY,'stop75',180,path)
        result=summarize([winner,loser],'stop75')
        self.assertEqual(result['stopped_final_winners'],1)
        self.assertEqual(result['positive_recovery_losers'],1)
        self.assertAlmostEqual(result['saved_losing_proxy_usd'],.6/.95)
        self.assertAlmostEqual(result['sacrificed_winning_proxy_usd'],.4/.95)
        self.assertAlmostEqual(result['delta_vs_hold_usd'],.2/.95)

    def test_zero_price_stop_does_not_count_as_saved_principal(self):
        path=exit_path([(0,.95),(60,0)],0,120,65)
        r=summarize([policy_row(source(False),CITY,'stop65',120,path)],'stop65')
        self.assertEqual(r['stopped_final_losers'],1)
        self.assertEqual(r['positive_recovery_losers'],0)
        self.assertEqual(r['saved_losing_proxy_usd'],0)

    def test_skip_with_no_position_does_not_require_monitoring(self):
        s=source(True);s.update(status='skip_filter',stake_proxy_pnl_usd='0',reason='history_price_below_45c')
        r=policy_row(s,CITY,'stop75')
        self.assertEqual(r['status'],'skip_filter');self.assertEqual(r['stake_proxy_pnl_usd'],0)
        self.assertIsNone(r['monitor_gap_seconds'])


if __name__=='__main__':unittest.main()
