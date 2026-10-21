import unittest
from datetime import time
from zoneinfo import ZoneInfo
from build_weather_95_hourly_report import group_first_signals
from audit_polymarket_weather_95 import replay
from test_audit_polymarket_weather_95 import payload, Z

class HourlyTests(unittest.TestCase):
    def row(self, day, entry):
        return dict(market_date=day,checkpoint_local=day+'T10:00:00+03:00',entry_decision_local=entry,status='signal',won='false',stake_proxy_pnl_usd=-1)
    def test_hour_boundaries_and_utc_conversion(self):
        rows=[self.row('2026-09-01','2026-09-01T07:59:00+00:00'),self.row('2026-09-02','2026-09-02T08:00:00+00:00')]
        groups=group_first_signals(rows,ZoneInfo('Europe/Istanbul'))
        self.assertEqual([g['signals'] for g in groups[:2]],[1,1])
        self.assertEqual(sum(g['signals'] for g in groups),2)
    def test_duplicate_day_rejected(self):
        row=self.row('2026-09-01','2026-09-01T11:00:00+03:00')
        with self.assertRaises(ValueError):group_first_signals([row,row],ZoneInfo('Europe/Istanbul'))
    def test_1900_rejected(self):
        with self.assertRaises(ValueError):group_first_signals([self.row('2026-09-01','2026-09-01T19:00:00+03:00')],ZoneInfo('Europe/Istanbul'))
    def test_single_checkpoint_matches_full_replay(self):
        p=payload([(10,0,.95),(18,0,.99)])
        full=[r for r in replay(p,Z,300) if r['checkpoint_local'][11:16]=='10:00']
        self.assertEqual(replay(p,Z,300,checkpoint_times=[time(10)]),full)

if __name__=='__main__': unittest.main()
