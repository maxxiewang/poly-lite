"""Check the initial archive independently using direct 61-minute windows."""
import csv
import gzip
import json
import unittest
from datetime import datetime
from pathlib import Path


class GasReplay(unittest.TestCase):
    def test_initial_sample(self):
        root = Path(__file__).resolve().parents[1] / 'output/weather/us_gas_daily'
        with (root / 'daily.csv').open() as f:
            rows = list(csv.DictReader(f))
        events = {e['startDate']: e for e in json.loads((root / 'events.json').read_text())}
        for threshold in (65, 75, 80, 90):
            sample = [r for r in rows if int(r['threshold']) == threshold
                      and '2026-12-25' <= r['date'] <= '2027-01-01']
            self.assertEqual(len(sample), 8)
            for r in sample:
                e = events[r['start']]
                with gzip.open(root / (e['slug'] + '.json.gz')) as f:
                    raw = json.load(f)
                start = int(datetime.fromisoformat(r['start'].replace('Z', '+00:00')).timestamp())//60*60
                end = int(datetime.fromisoformat(r['entry_et']).timestamp())-59
                hits = []
                for m in e['markets']:
                    self.assertEqual(json.loads(m['outcomes'])[0], 'Yes')
                    data = raw[json.loads(m['clobTokenIds'])[0]]['response']['data']
                    h = {x['timestamp']: x['price'] for x in data if x['resolution_seconds'] == 60}
                    values = [next(h[t-k] for k in range(0, 301, 60) if t-k in h)
                              for t in range(start, end+1, 60)]
                    for i in range(60, len(values)):
                        if threshold/100 <= values[i] < 1 and min(values[i-60:i]) >= .65:
                            hits.append((start+60*i, m['groupItemTitle'], values[i]))
                            break
                self.assertEqual(min(hits), (end, r['band'], float(r['price'])))
                self.assertAlmostEqual(float(r['proxy_usd']), (r['band']==r['winner'])/float(r['price'])-1)

    def test_coarse_windows(self):
        root = Path(__file__).resolve().parents[1] / 'output/weather/us_gas_daily'
        with (root / 'coarse.csv').open() as f:
            rows = list(csv.DictReader(f))
        for e in json.loads((root / 'events.json').read_text()):
            day = datetime.strptime(e['slug'][16:], '%B-%d-%Y').date().isoformat()
            for s in (300, 1800):
                with gzip.open(root / str(s) / (e['slug'] + '.json.gz')) as f:
                    raw = json.load(f)
                prices = {}
                for m in e['markets']:
                    data = raw[json.loads(m['clobTokenIds'])[0]]['response']['data']
                    prices[m['groupItemTitle']] = {x['timestamp']: x['price'] for x in data
                                                   if x['resolution_seconds'] == s}
                start = int(datetime.fromisoformat(e['startDate'].replace('Z', '+00:00')).timestamp())//s*s
                for r in rows:
                    if r['date'] != day or int(r['seconds']) != s or r['status'] != 'signal':
                        continue
                    end = int(datetime.fromisoformat(r['entry_et']).timestamp())+1-s
                    hits = []
                    for band, h in prices.items():
                        vals = [h[t] for t in range(start, end+1, s)]
                        n = 3600//s
                        for i in range(n, len(vals)):
                            if int(r['threshold'])/100 <= vals[i] < 1 and min(vals[i-n:i]) >= .65:
                                t = start+i*s
                                if all(other[t]<vals[i] for k, other in prices.items() if k != band):
                                    hits.append((t, band, vals[i]))
                                    break
                    self.assertEqual(min(hits), (end, r['band'], float(r['price'])))
                    self.assertAlmostEqual(float(r['proxy_usd']), (r['band']==r['winner'])/float(r['price'])-1)

    def test_time_gate(self):
        from zoneinfo import ZoneInfo
        et = ZoneInfo('America/New_York')
        root = Path(__file__).resolve().parents[1] / 'output/weather/us_gas_daily'
        with (root / 'time_daily.csv').open() as f:
            rows = list(csv.DictReader(f))
        with (root / 'coarse.csv').open() as f:
            baseline = {(r['date'], r['seconds']): r for r in csv.DictReader(f) if r['threshold']=='90'}
        self.assertEqual(len(rows), 74*2*5)
        for r in rows:
            if r['gate_et']=='open':
                old = baseline[r['date'], r['seconds']]
                if r['status']=='signal':
                    self.assertEqual(old['proxy_usd'], r['proxy_usd'])
                self.assertEqual(old['status']=='signal', r['status']=='signal')
            if r['status'] != 'signal':
                continue
            at = datetime.fromisoformat(r['entry_et'])
            if r['gate_et'] != 'open':
                gate = datetime.fromisoformat(r['date']+'T'+r['gate_et']).replace(tzinfo=et)
                self.assertGreaterEqual(at, gate)
            self.assertAlmostEqual(float(r['proxy_usd']), (r['band']==r['winner'])/float(r['price'])-1)
            self.assertGreaterEqual(float(r['price']), .90)
        selected = [r for r in rows if r['common']=='1' and r['seconds']=='300'
                    and r['gate_et']=='06:00' and r['status']=='signal']
        self.assertEqual(len(selected), 55)
        self.assertEqual(sum(int(r['win']) for r in selected), 55)
        self.assertAlmostEqual(sum(float(r['proxy_usd']) for r in selected), .880076, places=6)

    def test_bounded_times(self):
        from zoneinfo import ZoneInfo
        root = Path(__file__).resolve().parents[1] / 'output/weather/us_gas_daily'
        with (root / 'time_80_95_daily.csv').open() as f:
            rows = list(csv.DictReader(f))
        self.assertEqual(len(rows), 74*(26+14))
        self.assertEqual(len({(r['date'], r['seconds'], r['gate_et']) for r in rows}), len(rows))
        for r in rows:
            if r['status']=='signal':
                self.assertTrue(.80 <= float(r['price']) <= .95)
                self.assertAlmostEqual(float(r['proxy_usd']), (r['band']==r['winner'])/float(r['price'])-1)
        chosen = [r for r in rows if r['gate_et']=='03:15' and r['common']=='1']
        self.assertEqual(len(chosen), 53)
        events = {e['closedTime']: e for e in json.loads((root/'events.json').read_text())}
        for r in chosen:
            e = events[r['closed']]
            with gzip.open(root/'300'/(e['slug']+'.json.gz')) as f:
                raw = json.load(f)
            h = {}
            for m in e['markets']:
                data = raw[json.loads(m['clobTokenIds'])[0]]['response']['data']
                h[m['groupItemTitle']] = {x['timestamp']:x['price'] for x in data if x['resolution_seconds']==300}
            start = datetime.fromisoformat(r['date']+'T03:15').replace(tzinfo=ZoneInfo('America/New_York'))
            stop = datetime.strptime(r['closed'], '%Y-%m-%dT%H:%M:%S'+('.%f' if '.' in r['closed'] else '')+'%z')
            for t in range(int(start.timestamp())-300, int(stop.timestamp())-300, 300):
                p, band = max((v[t], k) for k, v in h.items())
                if .8 <= p <= .95 and all(v[t]<p for k,v in h.items() if k!=band) and min(
                        h[band][u] for u in range(t-3600,t,300)) >= .65:
                    self.assertEqual((r['band'], float(r['price']), datetime.fromisoformat(r['entry_et']).timestamp()),
                                     (band, p, t+300))
                    break
            else:
                self.assertEqual(r['status'], 'no_signal')
