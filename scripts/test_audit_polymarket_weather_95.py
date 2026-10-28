import unittest
import gzip
import json
from pathlib import Path
import tempfile
from unittest.mock import patch
from datetime import datetime, time
from zoneinfo import ZoneInfo
from audit_polymarket_weather_95 import replay, cities, CHECKPOINTS, fresh_through, upper_wilson, collect
from backtest_polymarket_weather_hybrid_threshold_grid import process_archived_event

Z = ZoneInfo('Asia/Tokyo')
def ts(h, m=0):
    return int(datetime(2026, 9, 1, h, m, tzinfo=Z).timestamp())
def payload(points, closed=20):
    meta = [dict(market_date='2026-09-01', event_slug='highest-temperature-in-tokyo-on-september-1-2026', event_start_utc=datetime.fromtimestamp(ts(0), Z).isoformat(), event_closed_utc=datetime.fromtimestamp(ts(closed), Z).isoformat(), yes_token=t, bucket_title=t, bucket_threshold=i, is_winner=str(t=='b').lower()) for i,t in enumerate(['a','b'])]
    histories = {t:[dict(t=ts(h,m),p=p if t=='a' else 1-p) for h,m,p in points] for t in ['a','b']}
    return dict(metadata=meta,histories=histories,exclusion=None)

class AuditTests(unittest.TestCase):
    def test_catalogue_and_grid(self):
        self.assertEqual({c['id'] for c in cities()},{2,6,8,49,50,51})
        self.assertEqual({c['id'] for c in cities("all")},{2,6,8,16,18,20,26,29,30,31,32,33,34,35,36,37,44,47,49,50,51})
        self.assertEqual(len(CHECKPOINTS),109)
        self.assertEqual(CHECKPOINTS[-1],time(19))
    def test_1800_signal_and_final_1900_exact_point(self):
        p=payload([(18,0,.95),(19,0,.97)])
        r=process_archived_event(p['metadata'],p['histories'],[time(18),time(19)],[95],Z,300,cutoff_clock=time(19))
        self.assertEqual([x['status'] for x in r],['signal','signal'])
        self.assertEqual(r[1]['selected_price_cents'],97)
        self.assertEqual(r[0]['won'],'false')
        self.assertEqual(r[0]['stake_proxy_pnl_usd'],-1)
    def test_no_entry_on_actual_close(self):
        p=payload([(18,0,.99)],closed=18)
        r=process_archived_event(p['metadata'],p['histories'],[time(18)],[95],Z,300,cutoff_clock=time(19))
        self.assertEqual(r[0]['status'],'market_ended_before_checkpoint')
    def test_monitor_gap_excluded_even_when_later_signal_exists(self):
        p=payload([(18,0,.8),(18,20,.96)])
        r={x['checkpoint_local'][11:16]:x for x in replay(p,Z,300)}
        self.assertEqual(r['18:00']['status'],'monitoring_panel_gap')
        self.assertEqual(r['18:20']['status'],'signal')
    def test_first_signal_stays_loser_after_favourite_changes(self):
        p=payload([(18,0,.95),(18,1,.01)])
        r={x['checkpoint_local'][11:16]:x for x in replay(p,Z,300)}
        self.assertEqual(r['18:00']['selected_bucket'],'a')
        self.assertEqual(r['18:00']['won'],'false')
    def test_1900_has_no_later_monitoring(self):
        p=payload([(19,0,.8),(19,1,.96)])
        r=process_archived_event(p['metadata'],p['histories'],[time(19)],[95],Z,300,cutoff_clock=time(19))
        self.assertEqual(r[0]['status'],'no_signal_before_end')
    def test_missing_bucket_invalidates_panel(self):
        p=payload([(18,0,.95)])
        p['histories']['b']=[]
        r=process_archived_event(p['metadata'],p['histories'],[time(18)],[95],Z,300,cutoff_clock=time(19))
        self.assertEqual(r[0]['status'],'no_fresh_panel_at_checkpoint')
    def test_no_unique_winner(self):
        p=payload([(18,0,.95)])
        p['metadata'][0]['is_winner']='true'
        r=process_archived_event(p['metadata'],p['histories'],[time(18)],[95],Z,300,cutoff_clock=time(19))
        self.assertEqual(r[0]['status'],'no_unique_final_winner')
    def test_corrupt_archive_refetched_and_valid_cache_reused(self):
        event={'slug':'highest-temperature-in-tokyo-on-september-1-2026'}
        with tempfile.TemporaryDirectory() as tmp:
            directory=Path(tmp)
            path=directory/'2026-09-01.json.gz'
            path.write_bytes(b'corrupt')
            with patch('audit_polymarket_weather_95.prepare',return_value=([], 'invalid_actual_closed_time')) as prep:
                collect(None,event,'Tokyo',directory)
                self.assertEqual(prep.call_count,1)
                collect(None,event,'Tokyo',directory)
                self.assertEqual(prep.call_count,1)
            with gzip.open(path,'rt') as f:
                self.assertEqual(json.load(f)['exclusion'],'invalid_actual_closed_time')
    def test_no_future_backfill(self):
        self.assertFalse(fresh_through({'a':[dict(t=101,p=.95)]},['a'],100,110,300))
    def test_zero_failures_not_zero_uncertainty(self):
        self.assertGreater(upper_wilson(0,20),upper_wilson(0,200))
        self.assertIsNone(upper_wilson(0,0))

if __name__=='__main__': unittest.main()
