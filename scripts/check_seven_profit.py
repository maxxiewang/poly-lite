"""Independent raw-point replay for the selected rules, using per-token binary search."""
from bisect import bisect_left, bisect_right
from concurrent.futures import ProcessPoolExecutor
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo
import gzip
import json
import math
from seven_profit import OUT, ROOT, read, parse_time, metadata_error


def verify(task):
    r, zone = task
    zone = ZoneInfo(zone)
    with gzip.open(ROOT/r['source']) as f:
        p = json.load(f)
    e, ms = p['event'], p['metadata']
    date = datetime.strptime(r['date'],'%Y-%m-%d').replace(tzinfo=zone)
    if metadata_error(ms) or p.get('exclusion'):
        assert r['status']=='excluded'
        return
    start = parse_time(e['startDate'])
    end = min(parse_time(e['closedTime']), int((date+timedelta(days=1)).timestamp()))
    begin = max(int(date.timestamp()), math.ceil(start/60)*60)
    if begin>=end:
        assert r['status']=='excluded'
        return
    data = []
    for m in ms:
        h = sorted((x['t'],x['p']) for x in p['histories'][m['yes_token']] if start<=x['t']<end)
        data.append(([x[0] for x in h],[x[1] for x in h]))
    def panel(t):
        prices = []
        for times,values in data:
            k = bisect_right(times,t)-1
            if k<0 or times[k]<t-300:
                return None
            prices.append(values[k])
        return prices
    n, f, q = int(r['minutes']), int(r['floor_c'])/100, int(r['entry_c'])/100
    history = [panel(t) for t in range(begin-60*n,begin,60)]
    for t in range(begin,end,60):
        now = panel(t)
        if not now:
            assert r['status']=='excluded'
            return
        price = max(now)
        if q<=price<=.95 and now.count(price)==1:
            i = now.index(price)
            if None in history:
                assert r['status']=='excluded'
                return
            times, values = data[i]
            if all(h[i]>=f for h in history) and all(x>=f for x in values[bisect_left(times,t-n*60):bisect_left(times,t)]):
                assert r['status']=='buy' and datetime.fromisoformat(r['entry_local']).timestamp()==t
                assert ms[i]['bucket_title']==r['bucket'] and float(r['price'])==price
                assert (ms[i]['is_winner']=='true')/price-1==float(r['proxy_usd'])
                return
        if n:
            history.pop(0)
            history.append(now)
    assert r['status']=='no_signal'


if __name__=='__main__':
    zones = {c['city']:c['timezone'] for c in read(OUT/'coverage.csv')}
    rows = read(OUT/'daily.csv')
    assert len(rows)==len({(r['city'],r['date']) for r in rows})==1553
    with ProcessPoolExecutor(5) as pool:
        list(pool.map(verify, ((r,zones[r['city']]) for r in rows), chunksize=8))
    print('Verified',len(rows),'city-days')
