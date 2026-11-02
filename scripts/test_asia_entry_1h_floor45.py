import unittest
from datetime import datetime,timezone
from zoneinfo import ZoneInfo

from audit_weather_price_tail_exit import audit_day
from backtest_asia_entry_1h_floor45 import classify,fixed_common,lookback_hour,prepared_series,verify_target_date
from test_weather_price_bands import DAY,START,fixture
from validate_asia_entry_1h_floor45 import independent_day


class AsiaHourTests(unittest.TestCase):
    def histories(self):
        return {k:[dict(t=t,p=p) for t in range(0,3661,60)] for k,p in [('a',.45),('b',.55)]}

    def test_entry_and_future_prices_do_not_repair_past(self):
        h=self.histories();h['a'][60]['p']=.99;h['a'][61]['p']=.01
        m=lookback_hour(prepared_series(h,0,4000),'a',3600,0)
        self.assertTrue(m['history_complete'])
        self.assertEqual(m['history_min_price_cents'],45)
        self.assertEqual(m['history_max_price_cents'],45)

    def test_full_panel_and_staleness_inclusive_at_300(self):
        h=self.histories();h['b']=h['b'][:20]+h['b'][25:]
        self.assertTrue(lookback_hour(prepared_series(h,0,4000),'a',3600,0)['history_complete'])
        h=self.histories();h['b']=h['b'][:20]+h['b'][26:]
        self.assertFalse(lookback_hour(prepared_series(h,0,4000),'a',3600,0)['history_complete'])

    def test_pre_open_window_is_unknown(self):
        m=lookback_hour(prepared_series(self.histories(),0,4000),'a',1800,0)
        self.assertFalse(m['history_complete'])
        self.assertEqual(m['history_observed_minutes'],30)

    def test_45_inclusive_skip_and_missing_are_distinct(self):
        row=dict(status='trade',stake_proxy_pnl_usd=1/.93-1,reason=None)
        self.assertEqual(classify(row,dict(history_complete=True,history_min_price_cents=45))['status'],'buy_hold')
        skipped=classify(row,dict(history_complete=True,history_min_price_cents=44.5))
        self.assertEqual(skipped['status'],'skip_filter');self.assertEqual(skipped['stake_proxy_pnl_usd'],0)
        unknown=classify(row,dict(history_complete=False))
        self.assertEqual(unknown['status'],'excluded');self.assertIsNone(unknown['stake_proxy_pnl_usd'])

    def test_common_cohort_keeps_filter_skips_but_requires_all_entries(self):
        rows=[dict(market_date=day,threshold_cents=q,status='skip_filter') for day in ('a','b') for q in range(90,99)]
        rows[-1]['status']='excluded'
        self.assertEqual(fixed_common(rows),{'a'})

    def test_target_day_and_entry_timestamp_use_city_timezone(self):
        p=fixture([(0,.95)])
        for key in ('startDate','closedTime'):
            ts=int(datetime.fromisoformat(p['event'][key]).timestamp())+16*3600
            p['event'][key]=datetime.fromtimestamp(ts,timezone.utc).isoformat()
        for m in p['metadata']:
            m['event_start_utc']=p['event']['startDate'];m['event_closed_utc']=p['event']['closedTime']
        for points in p['histories'].values():
            for point in points:point['t']+=16*3600
        tokyo,rows=audit_day(p,DAY,stops=(),zone=ZoneInfo('Asia/Tokyo'))
        karachi,_=audit_day(p,DAY,stops=(),zone=ZoneInfo('Asia/Karachi'))
        self.assertTrue(tokyo['start_after_target_day']);self.assertFalse(karachi['start_after_target_day'])
        self.assertEqual(rows[0]['entry_ts'],START+16*3600)
        self.assertTrue(rows[0]['entry_local'].endswith('+09:00'))

    def test_yearless_legacy_date_uses_explicit_archive_and_metadata(self):
        p=fixture([(0,.95)])
        p['event']['slug']='highest-temperature-in-seoul-on-september-1'
        p['market_date']=DAY
        self.assertEqual(verify_target_date(p,DAY),'archive_date_and_discovery_manifest')
        p['market_date']='2025-09-01'
        with self.assertRaises(AssertionError):verify_target_date(p,DAY)

    def test_independent_sweep_uses_60_past_samples_and_actual_entry(self):
        p=fixture([(t,.45) for t in range(0,3600,60)]+[(3600,.935),(3660,.01)],winner='a',stop=3700)
        error,rows=independent_day(p,DAY,ZoneInfo('Asia/Seoul'))
        self.assertIsNone(error)
        self.assertEqual(rows[92]['status'],'buy_hold')
        self.assertEqual(rows[92]['history_min_price_cents'],45)
        self.assertEqual(rows[92]['entry_ts'],START+3600)
        self.assertAlmostEqual(rows[92]['stake_proxy_pnl_usd'],1/.935-1)

    def test_independent_sweep_does_not_fill_past_panel_with_entry_quote(self):
        p=fixture([(t,.45) for t in range(0,3600,60)]+[(3600,.935)],winner='a',stop=3700)
        p['histories']['b']=[p['histories']['b'][0],p['histories']['b'][-1]]
        _,rows=independent_day(p,DAY,ZoneInfo('Asia/Seoul'))
        self.assertEqual(rows[92]['base_status'],'trade')
        self.assertEqual(rows[92]['status'],'excluded')
        self.assertIsNone(rows[92]['stake_proxy_pnl_usd'])


if __name__=='__main__':unittest.main()
