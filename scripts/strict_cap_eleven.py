"""Minute display-price proxy with a single exclusive 95-cent cap."""
from concurrent.futures import ProcessPoolExecutor
from datetime import datetime
from zoneinfo import ZoneInfo
import numpy as np
from extend_weather_13 import OUT,read,write_table
from refresh_eleven_minutes import DEST
from replay_eleven_minutes import signals,load_panel

RULES = [(w,q) for w in range(30,61,5) for q in range(75,95)]
WINDOW,LOW = np.array(RULES).T


def first(reason,entries):
    hit = np.full(len(RULES),-2 if reason=='no_signal' else -1)
    pending = np.ones(len(RULES),bool)
    for i,(_,p,_,_,complete,stable) in enumerate(entries):
        if p>=.95:
            continue
        match = pending & (LOW/100<=p)
        unknown = match & (complete<WINDOW)
        buy = match & ~unknown & (stable>=WINDOW)
        hit[unknown] = -1
        hit[buy] = i
        pending[unknown|buy] = False
        if not pending.any():
            break
    return hit


def run(old):
    city = old['city']
    zone = ZoneInfo(old['timezone'])
    rows = sorted([r for r in read(OUT/'merged.csv') if r['city']==city],key=lambda r:r['market_date'])
    updates = {r['date']:r for r in read(DEST/'refresh.csv') if r['city']==city}
    prior = {r['date']:r for r in read(DEST/'daily.csv') if r['city']==city and r['strategy']=='optimized'}
    values = np.full((len(rows),len(RULES)),np.nan)
    log = []
    for n,r in enumerate(rows):
        date = r['market_date']
        update = updates.get(date,{})
        if update.get('status')=='supplement':
            r.update(source=update['source'],sha256=update['sha256'])
        reason,panel = load_panel(r,zone) if r['source'] else (update.get('status',r['status']),None)
        entries,times = [],None
        if panel is not None:
            reason,entries = signals(panel)
            times = panel[1]
        hits = first(reason,entries)
        values[n,hits==-2] = 0
        if entries:
            profits = np.array([y/p-1 for _,p,y,*_ in entries])
            values[n,hits>=0] = profits[hits[hits>=0]]
        log.append((date,reason,hits,entries,times))
    grid = []
    for j,(w,q) in enumerate(RULES):
        v = values[:,j]
        days = np.isfinite(v).sum()
        trades = (np.abs(v)>0).sum()
        losses = (v<0).sum()
        total = np.nansum(v)
        grid.append(dict(city=city,minutes=w,lower_c=q,exclusive_cap_c=95,days=days,
                         trades=trades,losses=losses,win=1-losses/trades if trades else None,
                         rate=trades/days if days else None,usd=total,mean=total/trades if trades else None,
                         excluded=len(rows)-days,start=rows[0]['market_date'],end=rows[-1]['market_date'],
                         timezone=str(zone)))
    selected,daily = [],[]
    for mode,ids in [('search',range(len(grid))),('fixed60',range(len(grid)-20,len(grid)))]:
        j = max(ids,key=lambda k:(grid[k]['usd'],grid[k]['days'],-grid[k]['losses']))
        pair = [(values[i,j],float(prior[d]['usd'])) for i,(d,*_) in enumerate(log)
                if np.isfinite(values[i,j]) and prior[d]['usd']!='']
        selected.append(dict(mode=mode,**grid[j],paired_days=len(pair),paired_usd=sum(x for x,y in pair),
                             previous_paired_usd=sum(y for x,y in pair)))
        for i,(date,reason,hits,entries,times) in enumerate(log):
            h = hits[j]
            row = dict(mode=mode,city=city,date=date,minutes=RULES[j][0],lower_c=RULES[j][1],
                       action='signal' if h>=0 else 'no_signal' if h==-2 else 'excluded',
                       reason=('panel_or_history_gap' if reason in ('no_signal','panel_gap') else reason) if h==-1 else '',
                       usd='' if h==-1 else values[i,j])
            if h>=0:
                t,p,y,title,a,b = entries[h]
                assert RULES[j][1]/100<=p<.95 and min(a,b)>=RULES[j][0]
                row.update(time=datetime.fromtimestamp(int(times[t]),zone).isoformat(),price=p,winner=y,bucket=title)
            daily.append(row)
    return grid,selected,daily


if __name__=='__main__':
    with ProcessPoolExecutor(6) as pool:
        results = list(pool.map(run,read(DEST/'optimized.csv')))
    for i,label in enumerate(['grid','rank','daily']):
        rows = [r for group in results for r in group[i]]
        if i==1:
            rows.sort(key=lambda r:(r['mode']!='search',-r['usd']))
        write_table(DEST/('strict95_'+label+'.csv'),rows)
