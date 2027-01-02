"""Check rolling grid by direct price comparisons and explicit prior windows."""
from concurrent.futures import ProcessPoolExecutor
from datetime import datetime
from zoneinfo import ZoneInfo
import numpy as np
from extend_weather_13 import OUT, read, write_table
from refresh_eleven_minutes import DEST
from seven_profit import load_panel

BOUNDS = [(a,b) for a in range(75,96) for b in range(a,96)]
LO, HI = np.array(BOUNDS).T/100
RULES = [(w,a,b) for w in range(30,61,5) for a,b in BOUNDS]


def direct(panel):
    meta,t,prices,lows,valid = panel
    assert np.all(np.diff(t)==60)
    gaps = np.where(~valid[120:])[0]
    end = 120+gaps[0] if len(gaps) else len(t)
    hits = np.full((7,len(LO)),-1 if len(gaps) else -2)
    leader = prices.argmax(axis=0)
    top = prices[leader,np.arange(len(t))]
    idx = np.where((top>=.75)&(top<=.95)&((prices==top).sum(axis=0)==1))[0]
    idx = idx[(idx>=120)&(idx<end)]
    if len(idx):
        inside = (top[idx,None]>=LO)&(top[idx,None]<=HI)
        for out,w in zip(hits,range(30,61,5)):
            prior = idx[:,None]-np.arange(1,w+1)
            complete = valid[prior].all(axis=1)
            stable = (lows[leader[idx,None],prior]>=.65).all(axis=1)
            eligible = inside & (stable | ~complete)[:,None]
            cols = np.where(eligible.any(axis=0))[0]
            pos = eligible.argmax(axis=0)[cols]
            out[cols] = np.where(complete[pos],idx[pos],-1)
    return hits.ravel(),leader,top


def check(city):
    catalog = [r for r in read(OUT/'merged.csv') if r['city']==city]
    previous = [r for r in read(DEST/'grid.csv') if r['city']==city]
    base = next(r for r in read(OUT/'shortlist_11.csv') if r['city']==city)
    old = RULES.index(tuple(int(base[k]) for k in ('minutes','entry_c','cap_c')))
    days = {r['date']:r for r in read(DEST/'daily.csv') if r['city']==city and r['strategy']=='optimized'}
    winner = max(range(len(previous)),key=lambda j:(float(previous[j]['usd']),int(previous[j]['days']),RULES[j][2]))
    assert len(days)==len(catalog) and len(previous)==len(RULES)
    pnl = np.full((len(catalog),len(RULES)),np.nan)
    for i,row in enumerate(catalog):
        d = days[row['market_date']]
        zone = ZoneInfo(row['timezone'])
        panel = load_panel(row,zone)[1] if row['source'] else None
        if panel is None:
            assert d['action']=='excluded'
            continue
        hits,leader,top = direct(panel)
        y = np.array([int(m['is_winner']=='true') for m in panel[0]])
        assert y.sum()==1
        active = hits>=0
        h = hits[active]
        pnl[i,hits==-2] = 0
        pnl[i,active] = y[leader[h]]/top[h]-1
        j = hits[winner]
        if j>=0:
            assert d['time']==datetime.fromtimestamp(int(panel[1][j]),zone).isoformat()
            assert d['bucket']==panel[0][leader[j]]['bucket_title'] and float(d['price'])==top[j]
            assert float(d['usd'])==pnl[i,winner]
        else:
            assert d['action']==('excluded' if j==-1 else 'no_signal')
    for j,r in enumerate(previous):
        assert RULES[j]==tuple(int(r[k]) for k in ('minutes','entry','cap'))
        v = pnl[:,j]
        v = v[np.isfinite(v)]
        trades = np.count_nonzero(v)
        losses = (v<0).sum()
        for k,n in dict(days=len(v),trades=trades,losses=losses,usd=v.sum(),
                        win=1-losses/max(trades,1),rate=trades/len(v),mean=v.sum()/max(trades,1)).items():
            assert abs(float(r[k])-n)<1e-9,(city,j,k,n)
    candidates = [j for j,r in enumerate(previous) if float(r['mean'])>=.065 and
                  int(r['losses'])<int(previous[old]['losses']) and float(r['win'])>float(previous[old]['win'])]
    selected = max(candidates,key=lambda j:float(previous[j]['usd']),default=None)
    result = []
    for label,j in [('prior_shortlist',old),('max_usd',winner),('lower_losses',selected)]:
        if j is None:
            continue
        common = np.isfinite(pnl[:,[j,old]]).all(axis=1)
        v = pnl[common,j]
        b = pnl[common,old]
        result.append(dict(mode=label,**previous[j],paired_days=len(v),paired_usd=v.sum(),
                           baseline_usd=b.sum(),paired_losses=(v<0).sum(),baseline_losses=(b<0).sum(),
                           paired_win=(v>0).sum()/np.count_nonzero(v),baseline_win=(b>0).sum()/np.count_nonzero(b)))
    print(city,'OK',flush=True)
    return result


if __name__=='__main__':
    ranking = read(DEST/'optimized.csv')
    assert len(ranking)==11 and not any(r['status']=='supplement' for r in read(DEST/'refresh.csv'))
    with ProcessPoolExecutor(6) as pool:
        rows = [r for group in pool.map(check,[r['city'] for r in ranking]) for r in group]
    assert [{k:r[k] for k in ranking[0]} for r in rows if r['mode']=='max_usd']==ranking
    assert all(float(a['usd'])>=float(b['usd']) for a,b in zip(ranking,ranking[1:]))
    write_table(DEST/'audit.csv',rows)
