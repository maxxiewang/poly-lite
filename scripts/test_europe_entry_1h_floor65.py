import unittest
from datetime import datetime,timezone
from zoneinfo import ZoneInfo

from audit_weather_price_tail_exit import audit_day
from backtest_asia_entry_1h_floor45 import classify,lookback_hour,prepared_series,verify_target_date
from test_weather_price_bands import fixture,START
from validate_asia_entry_1h_floor45 import independent_day


def dated_payload(day,start,points,stop,slug):
    p=fixture(points,winner='a',stop=stop);shift=start-START
    p['market_date']=day;p['event']['slug']=slug
    for k in ('startDate','closedTime'):
        ts=int(datetime.fromisoformat(p['event'][k]).timestamp())+shift
        p['event'][k]=datetime.fromtimestamp(ts,timezone.utc).isoformat()
    for m in p['metadata']:
        m.update(market_date=day,event_slug=slug,event_start_utc=p['event']['startDate'],event_closed_utc=p['event']['closedTime'])
    for ps in p['histories'].values():
        for point in ps:point['t']+=shift
    return p


class EuropeFloor65Tests(unittest.TestCase):
    def test_65_is_inclusive_and_64_5_is_skipped(self):
        row=dict(status='trade',stake_proxy_pnl_usd=1/.95-1,reason=None)
        self.assertEqual(classify(row,dict(history_complete=True,history_min_price_cents=65),65)['status'],'buy_hold')
        r=classify(row,dict(history_complete=True,history_min_price_cents=64.5),65)
        self.assertEqual(r['status'],'skip_filter');self.assertEqual(r['reason'],'history_price_below_65c')

    def test_independent_replay_accepts_65_and_does_not_promote_64_5(self):
        for price,expected in [(.65,'buy_hold'),(.645,'skip_filter')]:
            p=fixture([(t,price) for t in range(0,3600,60)]+[(3600,.95)],winner='a',stop=3700)
            _,rows=independent_day(p,'2026-09-01',ZoneInfo('Europe/Rome'),floor=65)
            self.assertEqual(rows[95]['status'],expected)

    def test_dst_jump_uses_city_zone_and_3600_elapsed_seconds(self):
        day='2026-03-29';start=int(datetime(2026,3,29,0,30,tzinfo=timezone.utc).timestamp())
        p=dated_payload(day,start,[(t,.65) for t in range(0,3600,60)]+[(3600,.95)],7200,
                        'highest-temperature-in-munich-on-march-29-2026')
        a,rows=audit_day(p,day,stops=(),zone=ZoneInfo('Europe/Berlin'))
        r=next(r for r in rows if r['threshold_cents']==95)
        self.assertEqual(a['start_local'],'2026-03-29T01:30:00+01:00')
        self.assertEqual(r['entry_local'],'2026-03-29T03:30:00+02:00')
        f=lookback_hour(prepared_series(p['histories'],start,start+7200),'a',start+3600,start)
        self.assertTrue(f['history_complete']);self.assertEqual(f['history_observed_minutes'],60)

    def test_wrong_legacy_year_uses_end_date_only_for_date_not_cutoff(self):
        day='2025-01-26';start=int(datetime(2025,1,26,10,tzinfo=timezone.utc).timestamp())
        p=dated_payload(day,start,[(0,.5),(5*3600,.95)],18*3600,
                        'highest-temperature-in-london-on-jan-26-2024')
        for m in p['metadata']:m['event_end_utc']='2025-01-26T12:00:00+00:00'
        self.assertEqual(verify_target_date(p,day),'legacy_slug_year_disambiguated_by_preserved_end_date')
        _,rows=audit_day(p,day,stops=(),zone=ZoneInfo('Europe/London'))
        self.assertEqual(next(r for r in rows if r['threshold_cents']==95)['entry_ts'],start+5*3600)
        self.assertEqual(p['event']['closedTime'],'2025-01-27T04:00:00+00:00')

    def test_inconsistent_legacy_date_is_rejected(self):
        p=fixture([(0,.95)]);p['event']['slug']='highest-temperature-in-london-on-jan-26-2024'
        p['market_date']='2025-01-27'
        for m in p['metadata']:m.update(market_date='2025-01-27',event_end_utc='2025-01-27T12:00:00+00:00')
        with self.assertRaises(AssertionError):verify_target_date(p,'2025-01-27')


if __name__=='__main__':unittest.main()
