"""Incremental, 60-second-only archive. Never overwrite old observations."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from collections import Counter
from extend_weather_13 import (OUT, read, write_table, prices, load, store, normalize,
                               parse_time, prepare, metadata_error, cities, events, sha)

DEST = OUT/'eleven_minutes'
SKIP = {'米兰','莫斯科'}


def refresh(task):
    r,e = task
    city, day = r['city'],r['market_date']
    result = dict(city=city,date=day)
    if not e or not e.get('closed') or not e.get('closedTime'):
        return dict(result,status='pending')
    meta,err = prepare(e,city)
    if err or metadata_error(meta):
        return dict(result,status=err or metadata_error(meta))
    start,stop = parse_time(e['startDate']),parse_time(e['closedTime'])
    dest = DEST/'days'/r['city_id']/(day+'.json.gz')
    path = OUT/r['city_id']/'minute'/(day+'.json.gz')
    previous = load(path)['histories'] if path.exists() else {}
    hist = {}
    changes = 0
    for m in meta:
        token = m['yes_token']
        try:
            data = prices(token,start,stop,60)
        except Exception as exc:
            return dict(result,status='request_failed',error=str(exc))
        new = normalize({token:data},60,start,stop)[token]
        old = {x['t']:x['p'] for x in previous.get(token,[])}
        for x in new:
            if x['t'] not in old:
                old[x['t']]=x['p']
                changes+=1
        if not old:
            # A single absent bucket rules out a complete panel for the whole day.
            return dict(result,status='missing_minute_token',missing_token=token)
        hist[token]=[dict(t=t,p=p) for t,p in sorted(old.items())]
    if changes:
        store(dest,dict(version=1,fidelity_minutes=1,metadata=meta,event=e,histories=hist,
                        fetched_at=datetime.now(timezone.utc).isoformat(),exclusion=None))
        return dict(result,status='supplement',new_points=changes,source=str(dest),sha256=sha(dest))
    return dict(result,status='unchanged')


def main():
    DEST.mkdir(exist_ok=True)
    targets = [x for x in cities() if x[0]['city'] not in SKIP]
    with ThreadPoolExecutor(6) as pool:
        list(pool.map(events,targets))
    catalog = {c['city']:load(OUT/c['city_id']/'events.json.gz') for c,_,_ in targets}
    jobs = [(r,catalog[r['city']][r['market_date']]) for r in read(OUT/'merged.csv')
            if r['origin']=='increment' and r['city'] in catalog and r['frozen_status'] not in ('signal','no_signal')]
    with ThreadPoolExecutor(16) as pool:
        res=list(pool.map(refresh,sorted(jobs,key=lambda j:j[0]['market_date'],reverse=True)))
    write_table(DEST/'refresh.csv',res)
    print(Counter(x['status'] for x in res))


if __name__=='__main__':
    main()
