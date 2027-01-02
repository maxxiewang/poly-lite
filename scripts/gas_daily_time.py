"""Offline US gas daily start-time comparison on archived completed buckets."""
import argparse
import csv
import gzip
import json
from datetime import datetime, time
from statistics import mean
from gas_daily_replay import ROOT, ET, ts, token

STARTS = ('open', '03:00', '04:00', '05:00', '06:00')
KNOWN = ('signal', 'no_signal')


def replay(e, step, starts=STARTS, bounded=False):
    day = datetime.strptime(e['slug'][16:], '%B-%d-%Y').date()
    ms = e['markets']
    win = [float(json.loads(m['outcomePrices'])[json.loads(m['outcomes']).index('Yes')]) for m in ms]
    assert len(ms) == 6 and sorted(win) == [0]*5+[1] and all(m['closed'] for m in ms)
    with gzip.open(ROOT / str(step) / (e['slug'] + '.json.gz')) as f:
        archive = json.load(f)
    series = []
    for m in ms:
        data = archive[token(m)]['response']['data']
        h = {x['timestamp'] + step: x['price'] for x in data if x['resolution_seconds'] == step}
        assert all(t % step == 0 and 0 <= p <= 1 for t, p in h.items())
        series.append(h)
    start = int(ts(e['startDate'])) // step * step + step
    close = ts(e['closedTime'])
    n = 3600 // step
    panel = {t: [h[t] for h in series] for t in range(start, int(close)+1, step)
             if t < close and all(t in h for h in series)}
    for label in starts:
        gate = start if label == 'open' else int(datetime.combine(day, time.fromisoformat(label), ET).timestamp())
        row = dict(date=str(day), seconds=step, gate_et=label, closed=e['closedTime'],
                   winner=ms[win.index(1)]['groupItemTitle'], status='no_signal')
        if not panel:
            row.update(status='no_prices')
        elif gate >= close:
            row.update(status='closed')
        else:
            for t in range(max(start, gate-3600), int(close)+1, step):
                if t >= close:
                    break
                if t not in panel:
                    row.update(status='gap', missing_et=datetime.fromtimestamp(t, ET).isoformat())
                    break
                if t < max(gate, start+3600):
                    continue
                p = max(panel[t])
                i = panel[t].index(p)
                eligible = (.80 <= p <= .95) if bounded else (.90 <= p < 1)
                if eligible and panel[t].count(p) == 1 and all(
                        panel[t-k*step][i] >= .65 for k in range(1, n+1)):
                    row.update(status='signal', entry_et=datetime.fromtimestamp(t, ET).isoformat(),
                               band=ms[i]['groupItemTitle'], price=p, win=int(win[i]),
                               proxy_usd=round(win[i]/p-1, 10))
                    break
        yield row


def save(name, rows):
    with (ROOT / name).open('w', newline='') as f:
        w = csv.DictWriter(f, fieldnames=list(dict.fromkeys(k for r in rows for k in r)), lineterminator='\n')
        w.writeheader()
        w.writerows(rows)


def main(bounded=False):
    events = json.loads((ROOT / 'events.json').read_bytes())
    rows, summary = [], []
    for step in (300, 1800):
        # Only use aligned checkpoints so a future bucket cannot enter a decision.
        starts = STARTS
        if bounded:
            starts = ('open',) + tuple(f'{m//60:02d}:{m%60:02d}'
                                       for m in range(0, 361, max(15, step//60)))
        part = [r for e in events for r in replay(e, step, starts, bounded) if r['date'] >= '2026-10-18']
        bad = {r['date'] for r in part if r['status'] not in KNOWN}
        for r in part:
            r['common'] = int(r['date'] not in bad)
        rows.extend(part)
        for scope in ('common', 'available'):
            for label in starts:
                sub = [r for r in part if r['gate_et']==label and r['status'] in KNOWN
                       and (scope=='available' or r['common'])]
                hits = [r for r in sub if r['status']=='signal']
                total = sum(r['proxy_usd'] for r in hits)
                summary.append(dict(seconds=step, scope=scope, gate_et=label, days=len(sub),
                    trades=len(hits), no_signal=len(sub)-len(hits), wins=sum(r['win'] for r in hits),
                    mean_price=round(mean(r['price'] for r in hits),6) if hits else None,
                    total_usd=round(total,6), mean_usd=round(total/len(hits),6) if hits else None,
                    ge99=sum(r['price']>=.99 for r in hits),
                    after10=sum(datetime.fromisoformat(r['entry_et']).date().isoformat()==r['date']
                                and datetime.fromisoformat(r['entry_et']).hour>=10 for r in hits)))
    prefix = 'time_80_95' if bounded else 'time'
    if bounded:
        for row in summary:
            del row['ge99']
        summary.sort(key=lambda r: (r['seconds'], r['scope'], -r['total_usd']))
    save(prefix + '_daily.csv', rows)
    save(prefix + '_summary.csv', summary)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--bounded', action='store_true', help='80–95 cents inclusive, midnight to 06:00 ET')
    main(parser.parse_args().bounded)
