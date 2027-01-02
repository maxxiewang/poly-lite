"""Minute-only rolling strategy. Replay never opens a coarse price archive."""
from concurrent.futures import ProcessPoolExecutor
from datetime import datetime
from zoneinfo import ZoneInfo
import numpy as np
from extend_weather_13 import OUT, BASE, read, write_table
from refresh_eleven_minutes import DEST, SKIP
from seven_profit import load_panel, evaluate
from tune_weather_five import RULES, first_hits, stats


def signals(panel):
    meta, times, prices, lows, valid = panel
    gaps = np.flatnonzero(~valid[120:])
    stop = 120+gaps[0] if gaps.size else len(times)
    top = prices.max(axis=0)
    eligible = (top>=.75)&(top<=.95)&((prices==top).sum(axis=0)==1)
    idx = np.flatnonzero(eligible[120:stop])+120
    col = prices[:,idx].argmax(axis=0)
    t = np.arange(len(times))
    gap = np.maximum.accumulate(np.where(valid,-1,t))
    dip = np.maximum.accumulate(np.where(lows<.65,t,-1),axis=1)
    complete = np.minimum(60,idx-1-gap[idx-1])
    stable = np.minimum(60,idx-1-dip[col,idx-1])
    entries = [(j,top[j],int(meta[i]['is_winner']=='true'),meta[i]['bucket_title'],a,b)
               for j,i,a,b in zip(idx,col,complete,stable) if a<60 or b>=30]
    return 'panel_gap' if gaps.size else 'no_signal', entries


def replay(job):
    config, rows = job
    city = config['city']
    zone = ZoneInfo(config['timezone'])
    w,q = int(config['minutes']),int(config['entry_c'])
    old = RULES.index((w,q,95))
    values = np.full((len(rows),len(RULES)),np.nan)
    records = []
    for n,r in enumerate(rows):
        reason, panel = load_panel(r,zone) if r['source'] else (r['status'],None)
        entries = []
        times = None
        if panel is not None:
            reason, entries = signals(panel)
            _,times,prices,lows,valid = panel
        hits = first_hits(reason,entries)
        if panel is not None:
            actual = hits[old] if hits[old]<0 else entries[hits[old]][0]
            assert actual == evaluate(prices,lows,valid,120,(w,),(65,),q)[0], r
        values[n,hits==-2] = 0
        if entries:
            pnl = np.array([e[2]/e[1]-1 for e in entries])
            values[n,hits>=0] = pnl[hits[hits>=0]]
        records.append((r,reason,hits,entries,times))
    metrics = stats(values)
    grid = []
    for j,(window,lo,hi) in enumerate(RULES):
        m = {k:v[j].item() for k,v in metrics.items()}
        grid.append(dict(city=city,minutes=window,entry=lo,cap=hi,**m,
                         rate=m['trades']/m['days'] if m['days'] else None,
                         excluded=len(rows)-m['days'],timezone=str(zone),
                         start=rows[0]['market_date'],end=rows[-1]['market_date']))
    best = max(range(len(grid)),key=lambda j:(grid[j]['usd'],grid[j]['days'],RULES[j][2]))
    daily = []
    for label,j in [('original',old),('optimized',best)]:
        for n,(r,reason,hits,entries,times) in enumerate(records):
            h = hits[j]
            action = 'signal' if h>=0 else 'no_signal' if h==-2 else 'excluded'
            item = dict(strategy=label,city=city,date=r['market_date'],origin=r['origin'],
                        action=action,reason=('history_gap' if entries and any(
                        a<RULES[j][0] and RULES[j][1]/100<=p<=RULES[j][2]/100
                        for _,p,_,_,a,_ in entries) else reason) if h==-1 else '',
                        usd='' if h==-1 else values[n,j])
            if h>=0:
                t,p,y,title,_,_ = entries[h]
                item.update(time=datetime.fromtimestamp(int(times[t]),zone).isoformat(),
                            price=p,winner=y,bucket=title)
            daily.append(item)
    return grid,grid[old],grid[best],daily


def main():
    updates = {(r['city'],r['date']):r for r in read(DEST/'refresh.csv')}
    groups = {}
    for r in read(OUT/'merged.csv'):
        if r['city'] in SKIP:
            continue
        u = updates.get((r['city'],r['market_date']),{})
        if u.get('status')=='supplement':
            r.update(source=u['source'],sha256=u['sha256'],status='minute')
        elif not r['source']:
            r['status'] = u.get('status',r['status'])
        groups.setdefault(r['city'],[]).append(r)
    jobs = [(c,sorted(groups[c['city']],key=lambda r:r['market_date']))
            for c in read(BASE/'rank.csv') if c['city'] in groups]
    assert len(jobs)==11
    with ProcessPoolExecutor(6) as pool:
        grids,original,optimized,days = zip(*pool.map(replay,jobs))
    for label,ranking in [('original',original),('optimized',optimized)]:
        write_table(DEST/(label+'.csv'),sorted(ranking,key=lambda r:-r['usd']))
    write_table(DEST/'daily.csv',[d for group in days for d in group])
    write_table(DEST/'grid.csv',[r for group in grids for r in group])


if __name__=='__main__':
    main()
