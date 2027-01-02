"""Five independent entry diagnostics. Frozen city settings, no network."""
from concurrent.futures import ProcessPoolExecutor
from datetime import datetime
from zoneinfo import ZoneInfo
import gzip
import json
import math
import sys
import numpy as np
from seven_profit import load_panel, read, save
from weather_47_floor65 import DEST as BASE
from backtest_weather_price_bands import degree

OUT = BASE.parent/'entry_features_47'
FIELDS = 'ts token price delta5 delta15 delta30 dd30 back30 second second15 side higher lower jump'.split()


def order(titles):
    units = {v[1] for title in titles if (v:=degree(title))}
    assert len(units)==1, titles
    values = [degree(t,next(iter(units))) for t in titles]
    assert None not in values and len(set(values))==len(values), titles
    return np.argsort(np.argsort([v[0] for v in values]))


def features(panel, w, q):
    meta,times,x,low,valid = panel
    labels = [m['bucket_title'] for m in meta]
    winner = next(i for i,m in enumerate(meta) if m['is_winner']=='true')
    gap = np.flatnonzero(~valid[120:])
    stop = 120+gap[0] if len(gap) else len(valid)
    top = x.max(axis=0)
    mask = (top>=q/100)&(top<=.95)&((x==top).sum(axis=0)==1)
    idx = np.flatnonzero(mask[120:stop])+120
    if not len(idx):
        return labels,winner,bool(len(gap)),[]
    i = x[:,idx].argmax(axis=0)
    history = idx[:,None]-np.arange(w,0,-1)
    missing = np.flatnonzero(~valid[history].all(axis=1))
    limit = missing[0] if len(missing) else len(idx)
    good = (low[i[:,None],history].min(axis=1)>=.65)&(np.arange(len(idx))<limit)
    i,t = i[good],idx[good]
    blocked = bool(len(gap) or len(missing))
    if not len(t):
        return labels,winner,blocked,[]
    pos = order(labels)
    cur = x[i,t]
    path = x[i[:,None],t[:,None]-np.arange(30,-1,-1)]
    peak = np.maximum.accumulate(path,axis=1)
    others = x[:,t].copy()
    others[i,np.arange(len(t))]=-1
    second = others.max(axis=0)
    ties = others==second
    # Same current runner-up, not yesterday's or a previous runner-up.
    delta = np.where(ties,others-x[:,t-15],-2).max(axis=0)
    distance = pos[:,None]-pos[i]
    side = np.where(ties.sum(axis=0)==1,distance[others.argmax(axis=0),np.arange(len(t))],0)
    higher = np.where(distance>0,others,0).max(axis=0)
    lower = np.where(distance<0,others,0).max(axis=0)
    cents = lambda a: np.round(100*a,8)
    values = [times[t],i,cur,cents(cur-x[i,t-5]),cents(cur-x[i,t-15]),cents(cur-x[i,t-30]),
              cents((peak-path).max(axis=1)),cents(peak[:,-1]-cur),cents(second),cents(delta),side,
              cents(higher),cents(lower),pos[winner]-pos[i]]
    return labels,winner,blocked,np.column_stack(values).tolist()


def extract(task):
    config,rows = task
    zone = ZoneInfo(config['timezone'])
    path = OUT/'cache'/f"{config['city_id']}.gz"
    with gzip.open(path,'wt',compresslevel=2) as f:
        for r in rows:
            if r['status']!='buy':
                continue  # Adding a filter cannot create a candidate on a no-signal day.
            err,panel = load_panel(dict(r,market_date=r['date']),zone)
            assert not err
            labels,winner,blocked,values = features(panel,int(r['minutes']),int(r['entry_c']))
            t,i,p = values[0][:3]
            assert labels[int(i)]==r['bucket'] and float(r['price'])==p
            assert int(r['win'])==int(winner==i) and datetime.fromisoformat(r['entry_local']).timestamp()==t
            f.write(json.dumps([r['date'],labels,winner,blocked,values],ensure_ascii=False)+'\n')
    print(config['city'],flush=True)


def build():
    (OUT/'cache').mkdir(parents=True,exist_ok=True)
    daily = read(BASE/'daily.csv')
    with ProcessPoolExecutor(6) as pool:
        list(pool.map(extract,[(c,[r for r in daily if r['city']==c['city']]) for c in read(BASE/'rank.csv')]))


def filters(a):
    tests = {}
    for m in (5,15,30):
        change = a[f'delta{m}']
        tests['trend',f'delta{m}>0'] = change>0
        tests['trend',f'delta{m}<=0'] = change<=0
        for cut in (-5,-3,0,3,5,10):
            tests['trend',f'delta{m}>={cut}'] = change>=cut
    for cut in (3,5,10,15,20):
        tests['drawdown',f'dd30<={cut}'] = a['dd30']<=cut
        tests['drawdown',f'back30<={cut}'] = a['back30']<=cut
        tests['runner',f'second<={cut}'] = a['second']<=cut
    for cut in (-3,0,2,3,5,10):
        tests['runner',f'second15<={cut}'] = a['second15']<=cut
    for key in ('higher','lower'):
        for cut in (5,10,15,20):
            tests['direction',f'{key}<={cut}'] = a[key]<=cut
    tests['direction','avoid_hot_adjacent'] = a['side']!=1
    tests['direction','avoid_cold_adjacent'] = a['side']!=-1
    for cut in range(85,96):
        tests['price',f'cap{cut}'] = a['price']<=cut/100
    tests['price','exclude95'] = a['price']<.95
    return tests


def stats(rows):
    n = len(rows)
    total = math.fsum(rows)
    return dict(trades=n,losses=sum(v<0 for v in rows),total_usd=round(total,6),
                mean_usd=round(total/n,6) if n else None)


def analyze():
    from collections import defaultdict, Counter
    details, features_out = [], []
    results = defaultdict(list)
    groups = defaultdict(list)
    def group(key,label):
        groups[key,label].append(base)
    for c in read(BASE/'rank.csv'):
        zone = ZoneInfo(c['timezone'])
        with gzip.open(OUT/'cache'/f"{c['city_id']}.gz",'rt') as f:
            for line in f:
                day,labels,winner,blocked,values = json.loads(line)
                a = dict(zip(FIELDS,np.array(values).T))
                y = a.pop('jump')
                pnl = (y==0)/a['price']-1
                base = float(pnl[0])
                first = {k:float(v[0]) for k,v in a.items()}
                first.update(city=c['city'],date=day,entry=datetime.fromtimestamp(first['ts'],zone).isoformat(),
                             bucket=labels[int(first['token'])],winner=labels[winner],jump=int(y[0]),proxy_usd=base)
                features_out.append(first)
                for key in ['delta5','delta15','delta30','second15']:
                    group(key,'rise' if first[key]>0 else 'fall' if first[key]<0 else 'flat')
                for key in ['dd30','back30','second']:
                    group(key,next((f'up_to_{b}' for b in [3,5,10,15,20] if first[key]<=b),'over20'))
                group('price',int(round(first['price']*100,8)//5)*5)
                group('side',int(np.sign(first['side'])))
                group('settlement',int(np.clip(y[0],-2,2)))
                for key,ok in filters(a).items():
                    found = np.flatnonzero(ok)
                    k = int(found[0]) if len(found) else (-1 if blocked else -2)
                    value = float(pnl[k]) if k>=0 else 0.
                    results[key].append((base,k,value,c['city']))
                    if k!=0:
                        details.append(dict(city=c['city'],date=day,family=key[0],rule=key[1],
                            original=base,status='gap' if k==-1 else 'no_signal' if k==-2 else 'later',
                            entry=datetime.fromtimestamp(a['ts'][k],zone).isoformat() if k>=0 else '',
                            price=a['price'][k] if k>=0 else '',bucket=labels[int(a['token'][k])] if k>=0 else '',
                            proxy_usd=value if k!=-1 else ''))
    assert len(features_out)==4827 and sum(x['jump']!=0 for x in features_out)==355
    assert math.isclose(math.fsum(x['proxy_usd'] for x in features_out),285.62709901876104)
    save('features.csv',features_out,OUT)
    save('changes.csv',details,OUT)
    save('groups.csv',[dict(feature=k,group=label,**stats(v)) for (k,label),v in sorted(groups.items())],OUT)
    cities = []
    for name in sorted(set(r['city'] for r in features_out)):
        sub = [r for r in features_out if r['city']==name]
        cities.append(dict(city=name,**stats([r['proxy_usd'] for r in sub]),
                           hotter=sum(r['jump']>0 for r in sub),colder=sum(r['jump']<0 for r in sub),
                           adjacent=sum(abs(r['jump'])==1 for r in sub)))
    save('loss_direction.csv',cities,OUT)
    summary, by_city = [], []
    for (family,label),rows in results.items():
        for mode in ('skip','wait'):
            usable = [(b,k,v,c) for b,k,v,c in rows if mode=='skip' or k!=-1]
            gains = Counter()
            trades = []
            for b,k,v,c in usable:
                take = k==0 or (k>0 and mode=='wait')
                if take:
                    trades.append(v)
                gains[c] += (v if take else 0)-b
            if mode=='wait':
                for name in sorted(gains):
                    sub = [(b,k,v) for b,k,v,c in rows if c==name]
                    by_city.append(dict(city=name,family=family,rule=label,delta_usd=round(gains[name],6),
                                        unknown=sum(k==-1 for b,k,v in sub),
                                        base_usd=round(math.fsum(b for b,k,v in sub if k!=-1),6),
                                        **stats([v for b,k,v in sub if k>=0])))
            summary.append(dict(family=family,rule=label,mode=mode,**stats(trades),
                unknown=len(rows)-len(usable),later=sum(k>0 for b,k,v,c in usable) if mode=='wait' else 0,
                base_usd=round(math.fsum(b for b,k,v,c in usable),6),delta_usd=round(math.fsum(gains.values()),6),
                cities_up=sum(v>1e-9 for v in gains.values()),cities_down=sum(v< -1e-9 for v in gains.values())))
    save('city_filters.csv',by_city,OUT)
    save('filters.csv',sorted(summary,key=lambda r:(r['family'],r['mode'],-r['delta_usd'])),OUT)


if __name__=='__main__':
    if '--cached' not in sys.argv:
        build()
    analyze()
