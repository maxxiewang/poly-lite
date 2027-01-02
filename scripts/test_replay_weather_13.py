"""Independent validation of the incremental five-minute decisions."""
import unittest
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo
from replay_weather_13 import read, OUT, ROOT, DEST, extra_path, load, parse_time, decide


class FrozenReplay(unittest.TestCase):
    def test_reentry(self):
        t = 1798761600
        ms = [dict(is_winner='true',bucket_title='A'),dict(is_winner='false',bucket_title='B')]
        a = {t+299+300*j:.65 for j in range(-6,3)}
        a[t+299]=.96
        a[t+599]=.80
        b = {j:.1 for j in a}
        def check(close):
            return decide('2027-01-01',ZoneInfo('UTC'),30,80,ms,[a,b],t-1800,close)
        self.assertEqual(check(t+599)['status'],'no_signal')
        self.assertEqual(check(t+600)['price'],.80)
        del b[t+299]
        self.assertEqual(check(t+600)['status'],'panel_gap')

    def test_extra(self):
        results = {(r['city'],r['date']):r for r in read(DEST/'daily.csv')
                   if r['step']=='300' and r['origin']=='increment'}
        for r in read(OUT/'merged.csv'):
            if r['origin']!='increment' or r['finest_seconds'] not in ('60','300'):
                continue
            row = results[r['city'],r['market_date']]
            raw = load(ROOT/r['raw_path'])
            ms = raw['metadata']
            data = raw['prices'].get('300') or load(extra_path(r))
            lookup = {m['bucket_title']:{p['timestamp']:p['price'] for p in data[m['yes_token']]
                       if p['resolution_seconds']==300} for m in ms}
            date = datetime.fromisoformat(r['market_date']).replace(tzinfo=ZoneInfo(r['timezone']))
            begin = max(int(date.timestamp()),parse_time(ms[0]['event_start_utc']))//300*300
            stop = min(int((date+timedelta(days=1)).timestamp()),parse_time(r['closed_time']))
            complete = set.intersection(*(set(h) for h in lookup.values()))
            span = int(row['minutes'])*60
            for t in range(begin,stop-299,300):
                if t not in complete:
                    self.assertEqual(row['status'],'panel_gap')
                    break
                ranked = sorted((h[t],k) for k,h in lookup.items())
                p,k = ranked[-1]
                if ranked[-2][0]==p or not int(row['entry_c'])/100<=p<=.95:
                    continue
                window = set(range(t-span,t,300))
                if not window<=complete:
                    self.assertEqual(row['status'],'history_gap')
                    break
                if min(lookup[k][u] for u in window)>=.65:
                    self.assertEqual(row['status'],'buy')
                    self.assertEqual((datetime.fromisoformat(row['entry_local']).timestamp(),row['bucket'],float(row['price'])),(t+299,k,p))
                    self.assertAlmostEqual(float(row['proxy_usd']),(r['winner']==k)/p-1)
                    break
            else:
                self.assertEqual(row['status'],'no_signal')
