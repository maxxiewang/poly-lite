"""Offline behavioral tests for the unlimited-clock, disjoint-price bands."""
import math
import unittest
from datetime import datetime,timezone,timedelta

from backtest_weather_price_bands import band_index,degree,replay_day,summarize,compare_daily

CITY=dict(id=2,name='Seoul',name_cn='首尔',timezone='Asia/Seoul')
DAY='2026-09-01'
START=int(datetime(2026,9,1,tzinfo=timezone.utc).timestamp())


def fixture(points, winner='b', stop=3600):
    start=datetime.fromtimestamp(START,timezone.utc).isoformat()
    close=datetime.fromtimestamp(START+stop,timezone.utc).isoformat()
    meta=[dict(market_date=DAY,event_slug='highest-temperature-in-seoul-on-september-1-2026',
               event_start_utc=start,event_closed_utc=close,yes_token=token,
               bucket_title=f'{20+i}°C',bucket_threshold=str(i),
               final_yes_price=1 if token==winner else 0,is_winner=str(token==winner).lower())
          for i,token in enumerate(['a','b'])]
    return dict(event=dict(slug=meta[0]['event_slug'],startDate=start,closedTime=close),
                metadata=meta,exclusion=None,fidelity_minutes=1,
                histories={token:[dict(t=START+offset,p=p if token=='a' else 1-p) for offset,p in points] for token in ['a','b']})


class PriceBandTests(unittest.TestCase):
    def test_disjoint_boundaries_and_no_settlement_price_entry(self):
        self.assertEqual([band_index(p) for p in [.799,.8,.849,.85,.899,.9,.949,.95,.999,1]],
                         [None,0,0,1,1,2,2,3,3,None])

    def test_first_per_band_not_each_minute_or_repeated_crossing(self):
        p=fixture([(0,.81),(60,.83),(120,.86),(180,.91),(240,.96),(300,.02)])
        rows,_=replay_day(p,CITY,DAY)
        self.assertEqual([r['entry_price'] for r in rows],[.81,.86,.91,.96])
        self.assertTrue(all(r['failed'] and r['final_winner_is_higher'] for r in rows))
        self.assertTrue(all(r['stake_proxy_pnl_usd']==-1 for r in rows))

    def test_jumped_over_band_is_not_invented(self):
        rows,_=replay_day(fixture([(0,.81),(60,.96)]),CITY,DAY)
        self.assertEqual([r['band_index'] for r in rows],[0,3])

    def test_winning_entry_uses_actual_price_for_one_dollar(self):
        rows,_=replay_day(fixture([(0,.955)],winner='a'),CITY,DAY)
        self.assertEqual(rows[0]['band_index'],3)
        self.assertAlmostEqual(rows[0]['stake_proxy_pnl_usd'],1/.955-1)
        self.assertFalse(rows[0]['failed'])

    def test_downward_settlement_loss_is_not_upward(self):
        rows,_=replay_day(fixture([(0,.05)],winner='a'),CITY,DAY)
        self.assertTrue(rows[0]['failed'])
        self.assertFalse(rows[0]['final_winner_is_higher'])

    def test_actual_close_exclusive_and_no_end_date_fallback(self):
        rows,_=replay_day(fixture([(3600,.95)]),CITY,DAY)
        self.assertFalse(rows)
        p=fixture([(0,.95)]);p['event']['endDate']=p['event'].pop('closedTime')
        rows,audit=replay_day(p,CITY,DAY)
        self.assertFalse(rows);self.assertEqual(audit['exclusion'],'invalid_actual_closed_time')

    def test_no_local_1400_or_other_clock_filter(self):
        # 00:00 UTC is 09:00 Seoul, outside the former 10--17 grid.
        rows,_=replay_day(fixture([(0,.85)]),CITY,DAY)
        self.assertEqual(rows[0]['entry_local'][11:16],'09:00')

    def test_future_counterpart_not_backfilled_and_stale_panel_waits(self):
        p=fixture([])
        p['histories']=dict(a=[dict(t=START,p=.8),dict(t=START+301,p=.9)],
                            b=[dict(t=START+302,p=.1)])
        rows,audit=replay_day(p,CITY,DAY)
        self.assertEqual([r['band_index'] for r in rows],[2])
        self.assertEqual(rows[0]['entry_local'],datetime.fromtimestamp(START+302,timezone.utc).astimezone(__import__('zoneinfo').ZoneInfo(CITY['timezone'])).isoformat())
        self.assertEqual(rows[0]['invalid_panel_timestamps_before_entry'],2)
        p=fixture([(0,.81),(301,.91)])
        p['histories']['b']=p['histories']['b'][:1]
        rows,_=replay_day(p,CITY,DAY)
        self.assertEqual([r['band_index'] for r in rows],[0])

    def test_empty_history_is_no_fresh_panel_not_no_trade_success(self):
        p=fixture([(0,.9)]);p['histories']['b']=[]
        rows,audit=replay_day(p,CITY,DAY)
        self.assertFalse(rows);self.assertEqual(audit['exclusion'],'no_complete_fresh_panel')

    def test_invalid_points_and_nonunique_winners_are_explicit(self):
        p=fixture([(0,.9)]);p['histories']['a'][0]['p']=float('nan')
        rows,audit=replay_day(p,CITY,DAY)
        self.assertFalse(rows);self.assertEqual(audit['exclusion'],'invalid_price_points')
        p=fixture([(0,.9)]);p['metadata'][0]['is_winner']='true'
        self.assertEqual(replay_day(p,CITY,DAY)[1]['exclusion'],'no_unique_final_winner')

    def test_temperature_units_ranges_and_unicode_hyphens(self):
        for title,expected in [('50–51 °F',(50.,'F')),('-3°C',(-3.,'C')),('60 °F  or higher',(60.,'F')),('−2–−1°F',(-2.,'F'))]:
            self.assertEqual(degree(title),expected)
        self.assertIsNone(degree('unclear'))

    def test_missing_unit_only_inherits_consistent_same_event_unit(self):
        self.assertIsNone(degree('57 or higher'))
        self.assertEqual(degree('57 or higher','F'),(57.,'F'))
        p=fixture([(0,.9)]);p['metadata'][1]['bucket_title']='21 or higher'
        rows,audit=replay_day(p,CITY,DAY)
        self.assertTrue(rows[0]['final_winner_is_higher'])
        self.assertEqual(audit['unit_inferred_from_same_event'],['21 or higher'])

    def test_summary_uses_independent_samples_and_deduplicates_city_day_band(self):
        rows,audit=replay_day(fixture([(0,.81),(60,.86),(120,.91),(180,.96)]),CITY,DAY)
        result=summarize(CITY,rows,[audit])
        self.assertEqual([g['valid_entries'] for g in result['grid']],[1]*4)
        self.assertTrue(all(g['final_loss_rate']==1 for g in result['grid']))
        compare_daily(rows,list(reversed(rows)))
        with self.assertRaises(ValueError):summarize(CITY,rows+rows,[audit])
        wrong=[dict(r) for r in rows];wrong[0]['entry_price']=.82
        with self.assertRaises(ValueError):compare_daily(rows,wrong)


if __name__=='__main__':unittest.main()
