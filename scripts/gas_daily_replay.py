"""US Gas Price Daily. Run with --fetch for public archive, then without for offline replay."""
import csv, json, gzip, sys, time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from datetime import datetime, timedelta, date
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parents[1] / 'output/weather/us_gas_daily'
ET = ZoneInfo('America/New_York')
GAMMA = 'https://gamma-api.polymarket.com/events?series_id=12954&limit=500&closed=true'
CLOB = 'https://data-api.polymarket.com/v2/prices-history'


def ts(s):
    return datetime.strptime(s, '%Y-%m-%dT%H:%M:%S' + ('.%f' if '.' in s else '') + '%z').timestamp()


def token(m):
    return json.loads(m['clobTokenIds'])[json.loads(m['outcomes']).index('Yes')]


def archive(e):
    import requests
    path = ROOT / (e['slug'] + '.json.gz')
    if path.exists() and '--refresh' not in sys.argv:
        return
    data = {}
    with requests.Session() as client:
        for m in e['markets']:
            k = token(m)
            params = dict(tokenId=k, start=int(ts(e['startDate'])) // 60 * 60,
                          end=int(ts(e['closedTime'])) + 1, bucketSeconds=60, limit=3000)
            for i in range(5):
                try:
                    r = client.get(CLOB, params=params, timeout=25)
                    r.raise_for_status()
                    raw = r.json()
                    assert not raw['pagination']['has_more']
                    data[k] = dict(request=params, response=raw)
                    break
                except Exception:
                    if i == 4:
                        raise
                    time.sleep(2 ** i)
    with gzip.open(path, 'wt') as f:
        json.dump(data, f)
    print(path.name, [len(v['response']['data']) for v in data.values()], flush=True)


def fetch():
    import requests
    ROOT.mkdir(exist_ok=True, parents=True)
    r = requests.get(GAMMA, timeout=40)
    r.raise_for_status()
    events = r.json()
    assert 0 < len(events) < 500
    (ROOT / 'events.json').write_bytes(r.content)
    with ThreadPoolExecutor(10) as pool:
        list(pool.map(archive, events))


if __name__ == '__main__' and '--fetch' in sys.argv:
    fetch()
    sys.exit()


def replay(e, day):
    ms = e['markets']
    yes = [int(json.loads(m['outcomePrices'])[json.loads(m['outcomes']).index('Yes')]) for m in ms]
    assert len(ms) == 6 and sum(yes) == 1 and all(m['closed'] for m in ms)
    with gzip.open(ROOT / (e['slug'] + '.json.gz')) as f:
        raw = json.load(f)
    start, end = ts(e['startDate']), ts(e['closedTime'])
    histories = []
    for m in ms:
        rows = raw[token(m)]['response']['data']
        h = {r['timestamp'] + 59: r['price'] for r in rows if r['resolution_seconds'] == 60}
        assert all(0 <= p <= 1 for p in h.values())
        histories.append(h)
    times = range(int(start)//60*60 + 59, int(end), 60)
    last, run, trades = {}, [0]*6, {}
    gaps = valid = 0
    for t in times:
        for i, h in enumerate(histories):
            if t in h:
                last[i] = t, h[t]
        if len(last) < 6 or any(t - a > 300 for a, p in last.values()):
            run = [0]*6
            gaps += 1
            continue
        valid += 1
        prices = [last[i][1] for i in range(6)]
        i = prices.index(max(prices))
        p = prices[i]
        if run[i] >= 60 and prices.count(p) == 1 and p < 1:
            for level in (65, 75, 80, 90):
                if level not in trades and p >= level/100:
                    trades[level] = dict(entry_et=datetime.fromtimestamp(t, ET).isoformat(),
                        band=ms[i]['groupItemTitle'], price=p, win=yes[i],
                        proxy_usd=round(yes[i]/p-1, 10), gaps_before=gaps)
        run = [n+1 if v >= .65 else 0 for n, v in zip(run, prices)]
    return dict(date=day, start=e['startDate'], closed=e['closedTime'],
                winner=ms[yes.index(1)]['groupItemTitle'], points=sum(map(len, histories)),
                valid=valid, gaps=gaps), trades


def main():
    events = json.loads((ROOT / 'events.json').read_bytes())
    calendar = {datetime.strptime(e['slug'][16:], '%B-%d-%Y').date(): e for e in events}
    assert len(calendar) == len(events)
    rows = []
    day = min(calendar)
    while day <= max(calendar):
        info, trades = replay(calendar[day], day) if day in calendar else (dict(date=day), {})
        for level in (65, 75, 80, 90):
            status = ('no_event' if day not in calendar else 'no_prices' if not info['points']
                      else 'missing_before_signal' if level in trades and trades[level]['gaps_before']
                      else 'signal' if level in trades else 'incomplete' if info['gaps'] else 'no_signal')
            rows.append(dict(**info, threshold=level, status=status, **trades.get(level, {})))
        day += timedelta(days=1)
    with (ROOT / 'daily.csv').open('w', newline='') as f:
        writer = csv.DictWriter(f, lineterminator='\n', fieldnames=list(dict.fromkeys(k for r in rows for k in r)))
        writer.writeheader()
        writer.writerows(rows)
    result = {}
    for subset in ('through_entry', 'through_close'):
        result[subset] = {}
        for level in (65, 75, 80, 90):
            signals = [r for r in rows if r['threshold'] == level and r['status'] == 'signal'
                       and (subset == 'through_entry' or not r['gaps'])]
            total = sum(r['proxy_usd'] for r in signals)
            result[subset][level] = dict(n=len(signals), wins=sum(r['win'] for r in signals),
                total_usd=total, mean_usd=total/len(signals) if signals else None,
                mean_price=sum(r['price'] for r in signals)/len(signals) if signals else None)
    (ROOT / 'summary.json').write_text(json.dumps(result, indent=2) + '\n')
    print(result)


if __name__ == '__main__':
    main()
