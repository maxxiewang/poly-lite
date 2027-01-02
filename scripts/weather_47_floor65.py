"""47-city rolling replay with a fixed 65-cent history floor."""
from concurrent.futures import ProcessPoolExecutor
from zoneinfo import ZoneInfo
import gzip
import json
import sys
import numpy as np
from seven_profit import SOURCES, OUT, read, save, metrics, day_replay
from weather_profit_47 import configs

DEST = OUT.parent/'all_47_floor65_75_95'
WINDOWS = tuple(range(30,61,5))
GRID = [(w,q) for w in WINDOWS for q in range(75,96)]


def compute(c):
    audits = read(SOURCES[c['region']]/'cities'/str(c['city_id'])/'daily_audit.csv')
    zone = ZoneInfo(c['timezone'])
    assert [a['market_date'] for a in audits]==sorted(set(a['market_date'] for a in audits))
    with gzip.open(DEST/'cache'/f"{c['city_id']}.json.gz",'wt') as f:
        for a in audits:
            err, first, buys = day_replay(a,zone,WINDOWS,(65,),75)
            record = [a['market_date'],err,first.tolist(),{int(k):v for k,v in buys.items()},a['source'],a['sha256']]
            f.write(json.dumps(record,ensure_ascii=False)+'\n')
    print(c['city'],len(audits),flush=True)


def run():
    (DEST/'cache').mkdir(parents=True,exist_ok=True)
    with ProcessPoolExecutor(6) as pool:
        list(pool.map(compute,configs()))


def ranked(rows):
    return [dict(rank=i,**r) for i,r in enumerate(sorted(rows,key=lambda r:-r['total_usd']),1)]


def report():
    import math
    from collections import defaultdict
    grid, main, common_grid, daily, months = [], [], [], [], []
    for c in configs():
        with gzip.open(DEST/'cache'/f"{c['city_id']}.json.gz",'rt') as f:
            records = [json.loads(s) for s in f]
        first = np.array([r[2] for r in records])
        assert first.shape==(len(records),147)
        common = (first!=-1).all(axis=1)
        pnl = np.full(first.shape,np.nan)
        for i,row in enumerate(records):
            for k,buy in row[3].items():
                pnl[i,first[i]==int(k)]=buy['proxy_usd']
        def stats(j,mask):
            w,q = GRID[j]
            d = int(mask.sum())
            m = metrics(pnl[mask,j])
            return dict(city=c['city'],minutes=w,floor_c=65,entry_c=q,days=d,**m,
                        no_signal=d-m['trades'],excluded=len(records)-d,
                        win_pct=round(100*(1-m['losses']/m['trades']),3) if m['trades'] else None)
        own = [stats(j,first[:,j]!=-1) for j in range(len(GRID))]
        shared = [stats(j,common) for j in range(len(GRID))]
        grid.extend(own)
        common_grid.extend(shared)
        j = max(range(len(GRID)),key=lambda k:own[k]['total_usd'])
        w,q = GRID[j]
        adjacent = [r['total_usd'] for r in own if abs(r['minutes']-w)/5+abs(r['entry_c']-q)==1]
        main.append(dict(**own[j],archived=len(records),coverage_pct=round(100*own[j]['days']/len(records),2),
                         start=records[0][0],end=records[-1][0],timezone=c['timezone'],city_id=c['city_id'],
                         common_days=int(common.sum()),common_usd=shared[j]['total_usd'],
                         neighbor_min_usd=min(adjacent),neighbor_mean_usd=math.fsum(adjacent)/len(adjacent)))
        monthly = defaultdict(list)
        for i,(day,err,_,buys,source,sha) in enumerate(records):
            k = first[i,j]
            d = dict(city=c['city'],date=day,minutes=w,floor_c=65,entry_c=q,common=int(common[i]),
                     status='excluded' if k==-1 else 'no_signal' if k==-2 else 'buy',
                     exclusion=err if k==-1 else '',source=source,sha256=sha,**buys.get(str(k),{}))
            daily.append(d)
            monthly[day[:7]].append(d)
        for month,rows in monthly.items():
            vals = [r['proxy_usd'] for r in rows if r['status']=='buy']
            days = sum(r['status']!='excluded' for r in rows)
            months.append(dict(city=c['city'],month=month,days=days,trades=len(vals),
                               losses=sum(x<0 for x in vals),total_usd=math.fsum(vals) if days else None))
    uniform = []
    for j,(w,q) in enumerate(GRID):
        sub = grid[j::len(GRID)]
        n = sum(r['trades'] for r in sub)
        total = math.fsum(r['total_usd'] for r in sub)
        uniform.append(dict(minutes=w,floor_c=65,entry_c=q,days=sum(r['days'] for r in sub),trades=n,
                            losses=sum(r['losses'] for r in sub),total_usd=total,mean_usd=total/n if n else None))
    u = ranked(uniform)[0]
    chosen = [r for r in grid if (r['minutes'],r['entry_c'])==(u['minutes'],u['entry_c'])]
    assert len(chosen)==47
    common_best = [max(common_grid[i:i+147],key=lambda x:x['total_usd']) for i in range(0,len(grid),147)]
    for filename, rows in [('rank',ranked(main)),('grid',grid),('common',ranked(common_best)),
                           ('uniform',ranked(uniform)),('uniform_rank',ranked(chosen)),('daily',daily),
                           ('risk',sorted(main,key=lambda x:x['drawdown_usd'])),('monthly',months)]:
        save(filename+'.csv',rows,DEST)


def check():
    from check_seven_profit import verify
    zones = {r['city']:r['timezone'] for r in read(DEST/'rank.csv')}
    rows = read(DEST/'daily.csv')
    assert len(rows)==len({(r['city'],r['date']) for r in rows})==10125
    with ProcessPoolExecutor(6) as pool:
        list(pool.map(verify, ((r,zones[r['city']]) for r in rows), chunksize=10))
    print('Verified',len(rows),'city-days')


if __name__=='__main__':
    if '--cached' not in sys.argv:
        run()
    report()
    check()
