"""Supplementary fixed-resolution replays for archived US gas events."""
from gas_daily_replay import ROOT, ET, CLOB, ts, token
import csv, gzip, json, requests, sys, time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime


def download(pair):
    e, step = pair
    path = ROOT / str(step) / (e['slug'] + '.json.gz')
    if path.exists():
        return
    data = {}
    with requests.Session() as session:
        for m in e['markets']:
            k = token(m)
            params = dict(tokenId=k, start=int(ts(e['startDate']))//step*step,
                          end=int(ts(e['closedTime']))+1, bucketSeconds=step, limit=3000)
            for i in range(5):
                try:
                    r = session.get(CLOB, params=params, timeout=25)
                    r.raise_for_status()
                    raw = r.json()
                    assert not raw['pagination']['has_more']
                    data[k] = dict(request=params, response=raw)
                    break
                except Exception:
                    if i == 4:
                        raise
                    time.sleep(2**i)
    with gzip.open(path.with_suffix('.tmp'), 'wt') as f:
        json.dump(data, f)
    path.with_suffix('.tmp').replace(path)


if __name__ == '__main__' and '--fetch' in sys.argv:
    events = json.loads((ROOT / 'events.json').read_bytes())
    for step in [300, 1800]:
        (ROOT / str(step)).mkdir(exist_ok=True)
    with ThreadPoolExecutor(10) as pool:
        list(pool.map(download, [(e, s) for s in (300, 1800) for e in events]))
    sys.exit()


def simulate(e, step):
    day = datetime.strptime(e['slug'][16:], '%B-%d-%Y').date()
    start, stop = ts(e['startDate']), ts(e['closedTime'])
    ms = e['markets']
    y = [float(json.loads(m['outcomePrices'])[json.loads(m['outcomes']).index('Yes')]) for m in ms]
    assert len(ms) == 6 and sorted(y) == [0]*5+[1] and all(m['closed'] for m in ms)
    with gzip.open(ROOT / str(step) / (e['slug'] + '.json.gz')) as f:
        raw = json.load(f)
    histories = []
    for m in ms:
        data = raw[token(m)]['response']['data']
        h = {x['timestamp']: x['price'] for x in data if x['resolution_seconds'] == step}
        assert all(t % step == 0 and 0 <= p <= 1 for t, p in h.items())
        histories.append(h)
    points = sum(map(len, histories))
    n = 3600 // step
    run, gaps, signals = [0]*6, 0, {}
    for t in range(int(start)//step*step, int(stop)-step+1, step):
        if not all(t in h for h in histories):
            gaps += 1
            run = [0]*6
            continue
        prices = [h[t] for h in histories]
        p = max(prices)
        i = prices.index(p)
        if run[i] >= n and prices.count(p) == 1 and p < 1:
            for level in (65, 75, 80, 90):
                if level not in signals and p >= level/100:
                    signals[level] = dict(entry_et=datetime.fromtimestamp(t+step-1, ET).isoformat(),
                        band=ms[i]['groupItemTitle'], price=p, win=int(y[i]),
                        proxy_usd=round(y[i]/p-1, 10), gaps_before=gaps)
        run = [a+1 if v >= .65 else 0 for a, v in zip(run, prices)]
    for level in (65, 75, 80, 90):
        hit = signals.get(level, {})
        status = ('no_prices' if not points else 'missing_before_signal' if hit.get('gaps_before')
                  else 'signal' if hit else 'incomplete' if gaps else 'no_signal')
        yield dict(date=str(day), seconds=step, threshold=level, status=status,
                   winner=ms[y.index(1)]['groupItemTitle'], points=points, gaps=gaps, **hit)


def main():
    from collections import Counter
    events = json.loads((ROOT / 'events.json').read_bytes())
    rows = [r for step in (300, 1800) for e in events for r in simulate(e, step)]
    with (ROOT / 'coarse.csv').open('w', newline='') as f:
        w = csv.DictWriter(f, fieldnames=list(dict.fromkeys(k for r in rows for k in r)), lineterminator='\n')
        w.writeheader()
        w.writerows(rows)
    for step in (300, 1800):
        for level in (65, 75, 80, 90):
            sub = [r for r in rows if r['seconds']==step and r['threshold']==level and r['date'] >= '2026-10-18']
            hits = [r for r in sub if r['status']=='signal']
            print(step, level, Counter(r['status'] for r in sub), min(r['date'] for r in sub if r['points']),
                  sum(r['win'] for r in hits), sum(r['proxy_usd'] for r in hits),
                  [r['date'] for r in hits if not r['win']])


if __name__ == '__main__':
    main()
