"""Append-only public daily archive, separately indexed by actual price resolution."""
from concurrent.futures import ThreadPoolExecutor, ProcessPoolExecutor
from datetime import date, datetime, timedelta, timezone
import csv, gzip, hashlib, json, sys, threading, time
from pathlib import Path
import requests
from audit_polymarket_weather_95 import prepare
from restore_weather_price_archives import metadata_error
from download_polymarket_temperature_city_history import parse_time

ROOT = Path(__file__).resolve().parents[1]
BASE = ROOT/'output/weather/all_47_floor65_75_95'
OUT = BASE.parent/'shortlist_13_through_20270101'
END = date(2027,1,1)
GAMMA = 'https://gamma-api.polymarket.com/events'
API = 'https://data-api.polymarket.com/v2/prices-history'
local = threading.local()


def read(path):
    with path.open(encoding='utf-8-sig') as f:
        return list(csv.DictReader(f))


def get(url, params=None, allow404=False):
    if not hasattr(local,'session'):
        local.session = requests.Session()
    for i in range(6):
        try:
            r = local.session.get(url,params=params,timeout=25)
            if allow404 and r.status_code==404:
                return None
            r.raise_for_status()
            return r.json()
        except (ValueError,requests.RequestException):
            if i==5:
                raise
            time.sleep(2**i)


def store(path, obj):
    path.parent.mkdir(parents=True,exist_ok=True)
    tmp = path.with_suffix('.part')
    with gzip.open(tmp,'wt',compresslevel=2) as f:
        json.dump(obj,f,ensure_ascii=False,separators=(',',':'))
    tmp.replace(path)


def load(path):
    with gzip.open(path) as f:
        return json.load(f)


def cities():
    daily = read(BASE/'daily.csv')
    chosen = {49,36,33,6,18,23,37,20,32,8,14,47,30}
    configs = [c for c in read(BASE/'rank.csv') if int(c['city_id']) in chosen]
    assert len(configs)==13
    for c in configs:
        rows = [r for r in daily if r['city']==c['city']]
        assert rows[-1]['date']==c['end']
        legacy = load(ROOT/rows[-1]['source'])
        prefix = legacy['event']['slug'].split('-on-')[0]+'-on-'
        yield c,rows,prefix


def targets(c,prefix):
    last = date.fromisoformat(c['end'])
    for i in range(1,(END-last).days+1):
        day = last+timedelta(i)
        yield str(day), prefix+day.strftime('%B-%d-%Y').lower().replace('-0','-')


def events(task):
    c,_,prefix = task
    path = OUT/c['city_id']/'events.json.gz'
    if path.exists():
        saved = load(path)
        changed = False
        for day,slug in targets(c,prefix):
            e = saved.get(day)
            if not e or not e.get('closedTime') or not e.get('closed'):
                new = get(GAMMA+'/slug/'+slug,allow404=True)
                if new and new.get('closed') and new.get('closedTime'):
                    assert new['slug']==slug
                    saved[day] = new
                    changed = True
        if changed:
            store(path,saved)
        return
    anchor = get(GAMMA+'/slug/'+prefix+'december-31-2026')
    series = anchor['series'][0]['id']
    page = get(GAMMA,dict(series_id=series,limit=140,order='endDate',ascending='false'))
    by_slug = {e['slug']:e for e in page}
    results = {}
    for day,slug in targets(c,prefix):
        event = by_slug.get(slug) or get(GAMMA+'/slug/'+slug,allow404=True)
        if event:
            assert event['slug']==slug
        results[day] = event
    store(path,results)
    print(c['city'],len(results),sum(bool(e and e.get('closed')) for e in results.values()),flush=True)


# Probe boundaries observed from the public API on 2027-01-02.
CUTS = [(60,'2026-12-25T15:00:00Z'),(300,'2026-11-01T00:00:00Z'),
        (1800,'2026-10-01T00:00:00Z'),(10800,'2026-01-01T00:00:00Z')]


def prices(k,a,b,step):
    args = dict(tokenId=k,start=a//step*step,end=b+1,bucketSeconds=step,limit=5000)
    result = []
    seen = set()
    while True:
        page = get(API,args)
        result.extend(page['data'])
        if not page['pagination']['has_more']:
            return result
        cursor = page['pagination']['next_cursor']
        assert cursor and cursor not in seen
        seen.add(cursor)
        args['cursor'] = cursor


def archive(task):
    c,day,e = task
    folder = OUT/c['city_id']/'days'
    path = folder/(day+'.json.gz')
    if path.exists():
        return
    meta,err = prepare(e,c['city'])
    err = err or metadata_error(meta)
    assert not err, (day,err)
    a,b = parse_time(e['startDate']),parse_time(e['closedTime'])
    assert all(m['market_date']==day for m in meta)
    tokens = [m['yes_token'] for m in meta]
    # Only native one-minute prices are eligible. Never fall back to coarser buckets.
    data = {k:prices(k,a,b,60) for k in tokens}
    if not all(any(x['resolution_seconds']==60 for x in h) for h in data.values()):
        raise RuntimeError(f"{c['city']} {day}: incomplete 1-minute history; no fallback")
    layers = {'60':data}
    store(path,dict(slug=e['slug'],metadata=meta,prices=layers,fetched=datetime.now(timezone.utc).isoformat()))
    print(c['city'],day,list(layers),flush=True)


def tasks():
    work = []
    for c,_,_ in cities():
        for day,e in load(OUT/c['city_id']/'events.json.gz').items():
            if e and e.get('closed') and e.get('closedTime'):
                work.append((c,day,e))
    return sorted(work,key=lambda x:x[1],reverse=True)


def fetch():
    with ThreadPoolExecutor(6) as pool:
        list(pool.map(events,cities()))
    with ThreadPoolExecutor(24) as pool:
        list(pool.map(archive,tasks()))


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def write_table(path,rows):
    tmp = path.with_suffix('.part')
    with tmp.open('w',newline='') as f:
        w = csv.DictWriter(f,fieldnames=list(dict.fromkeys(k for r in rows for k in r)),lineterminator='\n')
        w.writeheader()
        w.writerows(rows)
    tmp.replace(path)


def normalize(data,step,a,b):
    result = {}
    for token,items in data.items():
        points = {}
        for x in items:
            resolution = x['resolution_seconds']
            assert resolution in (step,0) and 0<=x['price']<=1
            if resolution==0:
                continue
            # The end of a bucket is the earliest conservative observation time.
            t = x['timestamp']+step-1
            if a<=t<b:
                assert t not in points or points[t]==x['price']
                points[t] = x['price']
        result[token] = [dict(t=t,p=p) for t,p in sorted(points.items())]
    return result


def added(c,d,e):
    folder = OUT/c['city_id']
    row = dict(city=c['city'],city_id=c['city_id'],timezone=c['timezone'],market_date=d,
               origin='increment',slug=e and e['slug'],closed_time=e and e.get('closedTime'))
    if not e or not e.get('closed') or not e.get('closedTime'):
        return dict(row,status='missing_event' if not e else 'pending' if not e.get('closed') else 'invalid_close')
    path = folder/'days'/(d+'.json.gz')
    if not path.exists():
        return dict(row,status='missing_download')
    payload = load(path)
    meta,err = prepare(e,c['city'])
    assert not err and not metadata_error(meta) and meta==payload['metadata'] and payload['slug']==e['slug']
    assert all(m['market_date']==d for m in meta)
    row.update(raw_path=str(path.relative_to(ROOT)),raw_sha256=sha(path),
               winner=next(m['bucket_title'] for m in meta if m['is_winner']=='true'))
    a,b = parse_time(e['startDate']),parse_time(e['closedTime'])
    row['status']='no_complete_token_set'
    for key,data in sorted(payload['prices'].items(),key=lambda pair:int(pair[0])):
        step = int(key)
        assert set(data)=={m['yes_token'] for m in meta}
        history = normalize(data,step,a,b)
        row['points_'+key]=sum(map(len,history.values()))
        if not all(history.values()):
            continue
        if row['status']=='no_complete_token_set':
            row.update(status='minute' if step==60 else 'coarse',finest_seconds=step)
        if step==60:
            dest=folder/'minute'/(d+'.json.gz')
            expected=dict(version=1,fetched_at=payload['fetched'],fidelity_minutes=1,event=e,
                          metadata=meta,histories=history,exclusion=None,price_source=API)
            if not dest.exists():
                store(dest,expected)
            assert load(dest)==expected
            row.update(source=str(dest.relative_to(ROOT)),sha256=sha(dest))
    return row


def index_city(task):
    from collections import Counter
    from zoneinfo import ZoneInfo
    from seven_profit import day_replay
    c,old,prefix = task
    history = []
    for r in old:
        assert sha(ROOT/r['source'])==r['sha256']
        history.append(dict(city=c['city'],city_id=c['city_id'],timezone=c['timezone'],
                            market_date=r['date'],origin='legacy',status='legacy',
                            source=r['source'],sha256=r['sha256'],previous_status=r['status']))
    catalog = load(OUT/c['city_id']/'events.json.gz')
    extra = []
    for d,slug in targets(c,prefix):
        e = catalog[d]
        assert not e or e['slug']==slug
        row = added(c,d,e)
        if row['status']=='minute':
            err,first,buys=day_replay(row,ZoneInfo(c['timezone']),(int(c['minutes']),),(65,),int(c['entry_c']))
            row['frozen_status'] = 'unknown' if first[0]==-1 else 'no_signal' if first[0]==-2 else 'signal'
        extra.append(row)
    dates = [r['market_date'] for r in history+extra]
    assert dates==sorted(set(dates)) and dates[-1]==str(END)
    counts = Counter(r['status'] for r in extra)
    eligible = sum(r.get('frozen_status') in ('no_signal','signal') for r in extra)
    settled = [r['market_date'] for r in extra if r['status'] in ('minute','coarse','no_complete_token_set')]
    return history+extra, dict(city=c['city'],city_id=c['city_id'],timezone=c['timezone'],
        legacy_first=dates[0],legacy_end=c['end'],legacy_files=len(old),new_days=len(extra),
        latest_closed=max(settled,default=''),new_closed=len(settled),pending=counts['pending'],
        minute=counts['minute'],eligible=eligible,coarse=counts['coarse'],
        other=len(extra)-counts['minute']-counts['coarse']-counts['pending'],
        **{'sec_'+str(s):sum(r.get('finest_seconds')==s for r in extra) for s,_ in CUTS})

def index():
    from collections import Counter
    merged,coverage = [],[]
    with ProcessPoolExecutor(5) as pool:
        for rows,counts in pool.map(index_city,cities()):
            merged.extend(rows)
            coverage.append(counts)
    assert len(coverage)==13
    assert not any(r['status']=='missing_download' for r in merged)
    write_table(OUT/'merged.csv',merged)
    write_table(OUT/'coverage.csv',coverage)
    write_table(OUT/'minute_index.csv',[r for r in merged if r.get('source')])
    print(Counter(r['status'] for r in merged))
    print(Counter(r.get('finest_seconds') for r in merged if r['origin']=='increment'))
    print(Counter(r.get('frozen_status') for r in merged if r['status']=='minute'))


if __name__=='__main__':
    if '--offline' not in sys.argv:
        fetch()
    index()
