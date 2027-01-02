"""Constrained descriptive grid on the frozen 13-city five-minute archive."""
from concurrent.futures import ProcessPoolExecutor
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo
import sys
import math
import numpy as np
from replay_weather_13 import OUT, DEST, BASE, read, write_table, five_panel, store, load

SAVE = OUT/'five_city_search'
CITIES = ['休斯顿','芝加哥','米兰','莫斯科','华沙']
WINDOWS = range(30,61,5)
BOUNDS = [(q,cap) for q in range(75,96) for cap in range(q,96)]
RULES = [(w,q,cap) for w in WINDOWS for q,cap in BOUNDS]
LO,HI = np.array(BOUNDS).T-75


def candidates(panel,day,zone):
    if isinstance(panel,dict):
        return panel['status'],[]
    ms,histories,start,close = panel
    midnight = datetime.fromisoformat(day).replace(tzinfo=zone)
    begin = max(int(midnight.timestamp()),start)//300*300+299
    end = min(close,int((midnight+timedelta(days=1)).timestamp()))
    if begin>=end:
        return 'outside_day',[]
    entries = []
    for t in range(begin,end,300):
        if not all(t in h for h in histories):
            return 'panel_gap',entries
        prices = [h[t] for h in histories]
        p = max(prices)
        if not .75<=p<=.95 or prices.count(p)!=1:
            continue
        i = prices.index(p)
        complete = stable = 0
        for k in range(1,13):
            u = t-300*k
            if u<start or not all(u in h for h in histories):
                break
            complete = k
            if histories[i][u]>=.65 and stable==k-1:
                stable = k
        if complete<12 or stable>=6:
            entries.append([t,p,int(ms[i]['is_winner']=='true'),ms[i]['bucket_title'],complete*5,stable*5])
    return 'no_signal',entries


def compute(city):
    rows = []
    for r in read(OUT/'merged.csv'):
        if r['city']==city:
            reason,entries = candidates(five_panel(r),r['market_date'],ZoneInfo(r['timezone']))
            rows.append([r['market_date'],r['origin'],reason,entries])
    store(SAVE/(city+'.json.gz'),rows)
    print(city,len(rows),flush=True)


def build():
    with ProcessPoolExecutor(5) as pool:
        list(pool.map(compute,CITIES))


def first_hits(reason,entries):
    default = -2 if reason=='no_signal' else -1
    if not entries:
        return np.full(len(RULES),default)
    price = np.array([r[1] for r in entries])
    complete = np.array([r[4] for r in entries])
    stable = np.array([r[5] for r in entries])
    thresholds = np.arange(75,96)/100
    left = thresholds.searchsorted(price,'right')-1
    right = thresholds.searchsorted(price,'left')
    result = []
    for w in WINDOWS:
        grid = np.full((21,21),len(price))
        ids = np.flatnonzero((complete<w)|(stable>=w))
        np.minimum.at(grid,(left[ids],right[ids]),ids)
        grid = np.minimum.accumulate(np.minimum.accumulate(grid[::-1],axis=0)[::-1],axis=1)
        j = grid[LO,HI]
        result.append(np.where(j==len(price),default,np.where(complete[j.clip(max=len(price)-1)]<w,-1,j)))
    return np.concatenate(result)


def stats(values):
    days = np.sum(~np.isnan(values),axis=0)
    trades = np.sum(np.nan_to_num(values)!=0,axis=0)
    losses = np.sum(values<0,axis=0)
    total = np.nansum(values,axis=0)
    return dict(days=days,trades=trades,losses=losses,win=1-losses/np.maximum(trades,1),
                usd=total,mean=total/np.maximum(trades,1))


def analyze(c):
    city = c['city']
    rows = load(SAVE/(city+'.json.gz'))
    hits = np.stack([first_hits(reason,entries) for _,_,reason,entries in rows])
    pnl = np.where(hits==-1,np.nan,0.)
    for i,(_,_,_,entries) in enumerate(rows):
        for j in np.unique(hits[i,hits[i]>=0]):
            _,p,y,*_=entries[j]
            pnl[i,hits[i]==j] = y/p-1
    old = RULES.index((int(c['minutes']),int(c['entry_c']),95))
    prior = [r for r in read(DEST/'daily.csv') if r['city']==city and r['step']=='300']
    assert len(prior)==len(rows)
    for i,r in enumerate(prior):
        k = hits[i,old]
        assert r['date']==rows[i][0]
        assert (k==-1 and r['status'] not in ('buy','no_signal')) or (k==-2 and r['status']=='no_signal') or (
            k>=0 and r['status']=='buy' and rows[i][3][k][0]==datetime.fromisoformat(r['entry_local']).timestamp()
            and float(r['proxy_usd'])==pnl[i,old])
    new = np.array([x[1]=='increment' for x in rows])
    paired = ~np.isnan(pnl) & ~np.isnan(pnl[:,old,None])
    sets = {'':stats(pnl),'new_':stats(pnl[new]),'matched_':stats(np.where(paired,pnl,np.nan)),
            'former_':stats(np.where(paired,pnl[:,old,None],np.nan))}
    result = []
    for j,(w,q,cap) in enumerate(RULES):
        r = dict(city=city,minutes=w,entry=q,cap=cap)
        for tag,values in sets.items():
            r.update({tag+k:v[j].item() for k,v in values.items()})
        r['qualified'] = int(r['mean']>=.065 and r['losses']<sets['']['losses'][old]
                             and r['win']>sets['']['win'][old] and r['matched_mean']>=.065
                             and r['matched_losses']<r['former_losses'] and r['matched_win']>r['former_win'])
        result.append(r)
    return rows,hits,pnl,old,result


# Research shortlist: prefer fewer losses in Warsaw and a higher recent mean in Milan.
PICKS = {'休斯顿':(30,80,95),'芝加哥':(35,80,87),'米兰':(30,83,87),
         '莫斯科':(50,87,92),'华沙':(60,89,95)}


def report():
    grid,summary,daily = [],[],[]
    for c in read(BASE/'rank.csv'):
        city = c['city']
        if city not in CITIES:
            continue
        rows,hits,pnl,old,result = analyze(c)
        grid.extend(sorted(result,key=lambda r:-r['usd']))
        j = RULES.index(PICKS[city])
        best = max((r for r in result if r['qualified']),key=lambda r:r['usd'])
        pick = result[j]
        assert pick['qualified'] and pick['losses']*3<=result[old]['losses']*2
        assert pick['trades']*2>=result[old]['trades']
        for label,row in [('old',result[old]),('max_qualified',best),('selected',pick)]:
            summary.append(dict(scope=label,**row))
        for (day,origin,reason,entries),k,base in zip(rows,hits[:,j],hits[:,old]):
            rec = dict(city=city,date=day,origin=origin,minutes=pick['minutes'],entry=pick['entry'],
                       cap=pick['cap'],status=reason if k==-1 and reason!='no_signal' else
                       'history_gap' if k==-1 else 'no_signal' if k==-2 else 'buy',paired=int(base!=-1 and k!=-1))
            if k>=0:
                t,p,y,bucket,*_=entries[k]
                rec.update(entry_local=datetime.fromtimestamp(t,ZoneInfo(c['timezone'])).isoformat(),
                           price=p,win=y,bucket=bucket,proxy_usd=y/p-1)
            daily.append(rec)
    write_table(SAVE/'grid.csv',grid)
    write_table(SAVE/'summary.csv',summary)
    write_table(SAVE/'daily.csv',daily)


def check(city):
    from replay_weather_13 import five_panel
    w,q,cap = PICKS[city]
    selected = {r['date']:r for r in read(SAVE/'daily.csv') if r['city']==city}
    for r in read(OUT/'merged.csv'):
        if r['city']!=city:
            continue
        d = selected[r['market_date']]
        panel = five_panel(r)
        if isinstance(panel,dict):
            assert d['status']==panel['status']
            continue
        ms,history,a,b = panel
        midnight = datetime.fromisoformat(r['market_date']).replace(tzinfo=ZoneInfo(r['timezone']))
        start = max(int(midnight.timestamp()),a)//300*300+299
        stop = min(b,int((midnight+timedelta(days=1)).timestamp()))
        status = 'no_signal' if start<stop else 'outside_day'
        for t in range(start,stop,300):
            if not all(t in h for h in history):
                status = 'panel_gap'
                break
            v = [h[t] for h in history]
            p = max(v)
            if not q/100<=p<=cap/100 or v.count(p)!=1:
                continue
            prev = range(t-w*60,t,300)
            if t-w*60<a or not all(u in h for h in history for u in prev):
                status = 'history_gap'
                break
            i = v.index(p)
            if min(history[i][u] for u in prev)>=.65:
                status = 'buy'
                assert datetime.fromisoformat(d['entry_local']).timestamp()==t
                assert d['bucket']==ms[i]['bucket_title'] and float(d['price'])==p
                assert float(d['proxy_usd'])==(ms[i]['is_winner']=='true')/p-1
                break
        assert (status==d['status'] or {status,d['status']}=={'panel_gap','history_gap'}), (city,d,status)
    print(city,len(selected),'verified',flush=True)


if __name__=='__main__':
    if '--cached' not in sys.argv:
        build()
    report()
    with ProcessPoolExecutor(5) as pool:
        list(pool.map(check,CITIES))
