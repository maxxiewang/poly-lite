import unittest
from datetime import datetime,timezone
from zoneinfo import ZoneInfo

from audit_weather_price_tail_exit import audit_day
from backtest_asia_entry_1h_floor45 import lookback_hour,prepared_series,verify_target_date
from test_europe_entry_1h_floor65 import dated_payload
from test_weather_price_bands import fixture
from validate_asia_entry_1h_floor45 import independent_day


class AmericaFloor65Tests(unittest.TestCase):
    def test_fahrenheit_bucket_keeps_price_floor(self):
        p=fixture([(t,.65) for t in range(0,3600,60)]+[(3600,.95)],winner='a',stop=3700)
        for m in p['metadata']:m['bucket_title']='82–83°F' if m['yes_token']=='a' else '84–85°F'
        _,rows=independent_day(p,'2026-09-01',ZoneInfo('America/Chicago'),floor=65)
        self.assertEqual(rows[95]['status'],'buy_hold')
        _,audited=audit_day(p,'2026-09-01',stops=(),zone=ZoneInfo('America/Chicago'))
        self.assertEqual(next(r for r in audited if r['threshold_cents']==95)['bucket'],'82–83°F')

    def test_utc_next_day_is_city_same_day(self):
        start=int(datetime(2026,9,2,1,30,tzinfo=timezone.utc).timestamp());day='2026-09-01'
        p=dated_payload(day,start,[(t,.65) for t in range(0,3600,60)]+[(3600,.95)],7200,
                        'highest-temperature-in-buenos-aires-on-september-1-2026')
        verify_target_date(p,day)
        a,rows=audit_day(p,day,stops=(),zone=ZoneInfo('America/Argentina/Buenos_Aires'))
        self.assertEqual(a['start_local'],'2026-09-01T22:30:00-03:00')
        self.assertEqual(next(r for r in rows if r['threshold_cents']==95)['entry_local'],'2026-09-01T23:30:00-03:00')
        _,independent=independent_day(p,day,ZoneInfo('America/Argentina/Buenos_Aires'),floor=65)
        self.assertEqual(independent[95]['status'],'buy_hold')

    def test_fall_back_repeated_hour_is_3600_elapsed_seconds(self):
        day='2026-11-01';start=int(datetime(2026,11,1,5,30,tzinfo=timezone.utc).timestamp())
        p=dated_payload(day,start,[(t,.65) for t in range(0,3600,60)]+[(3600,.95)],7200,
                        'highest-temperature-in-atlanta-on-november-1-2026')
        a,rows=audit_day(p,day,stops=(),zone=ZoneInfo('America/New_York'))
        self.assertEqual(a['start_local'],'2026-11-01T01:30:00-04:00')
        self.assertEqual(next(r for r in rows if r['threshold_cents']==95)['entry_local'],'2026-11-01T01:30:00-05:00')
        f=lookback_hour(prepared_series(p['histories'],start,start+7200),'a',start+3600,start)
        self.assertTrue(f['history_complete']);self.assertEqual(f['history_observed_minutes'],60)
        _,independent=independent_day(p,day,ZoneInfo('America/New_York'),floor=65)
        self.assertEqual(independent[95]['status'],'buy_hold')


if __name__=='__main__':unittest.main()
