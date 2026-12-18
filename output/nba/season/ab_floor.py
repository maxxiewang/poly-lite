"""Run offline in output/nba/season: python ab_floor.py trade (or minute)."""
from panel_rules import read,save,loadfile,tape,price
import csv,json,sys,bisect,collections
windows=(3,5,10,15,20)
def evidence(times,lows,t,n):
    end=bisect.bisect_left(times,t)
    assert times[end]==t
    start=bisect.bisect_right(times,t-60*n)-1
    if start<0:return (999999,-1,0)
    return (max(times[j]-times[j-1] for j in range(start+1,end+1)),
            min(lows[start:end]),end-bisect.bisect_left(times,t-60*n))
def pool(mode):
    rows=read(mode)
    ids=collections.defaultdict(list)
    for x in rows:
        ids[x['id']].append(x)
    md={m['id']:m for m in json.load(open('all_lines.json'))}
    for r in csv.DictReader(open(mode+'_lines.csv',encoding='utf-8-sig')):
        i=r['id']
        if i not in ids:continue
        a,b=int(r['start']),int(r['stop'])
        if mode=='minute':
            ticks=[(x['timestamp']+60,price(x['price'])) for x in loadfile('../over_audit/'+i)['data'] if x['resolution_seconds']==60 and a<=x['timestamp'] and x['timestamp']+60<b]
        else:ticks=[(t,p) for t,p in tape(md[i]) if a<=t<b]
        low={}
        for t,p in ticks:low[t]=min(low.get(t,1),p)
        times=sorted(low);lows=[low[t] for t in times]
        for x in ids[i]:
            assert low[x['t']]==x['low']
            x['ev']={n:evidence(times,lows,x['t'],n) for n in windows}
    assert rows==sorted(rows,key=lambda x:(x['game'],x['t'],x['line']))
    return rows
def simulate(mode):
    data=pool(mode);results=[];entries=[]
    for k in 'AB':
        z=[x for x in data if (x['quarter']==3 and x['left']>1080 and x['age']<=60 if k=='A' else x['quarter'] in (2,3,4) and x['left']>=360 and x['age']<=30 and 60*x['need']<=4.5*x['left'])]
        for lo,hi in [(l,h) for l in range(80,95) for h in sorted({l+1,95})]:
            q=[x for x in z if x['low']>=lo/100 and x['p']<hi/100]
            for gap in ([60] if mode=='minute' else [60,300]):
                for n,f in [(0,0)]+[(n,f) for n in windows for f in range(50,81,5)]:
                    picks={};covered=set()
                    for x in q:
                        g=x['game']
                        if g in picks:continue
                        if n:
                            age,m,c=x['ev'][n]
                            if age>gap:continue
                            covered.add(g)
                            if m<f/100:continue
                        picks[g]=x
                    if not n:base=picks;covered=set(base)
                    assert picks.keys()<=base.keys()
                    pnl=sum(x['pnl'] for x in picks.values());count=len(picks)
                    cfg=dict(strategy=k,lo=lo,hi=hi,maxgap=gap,minutes=n,floor=f)
                    results.append(dict(**cfg,eligible=len(base),with_history=len(covered),n=count,loss=sum(int(not x['win']) for x in picks.values()),usd=round(pnl,6),avg=round(pnl/count,6) if count else None,missing=len(base)-len(covered),changed_line=sum(x['id']!=base[g]['id'] for g,x in picks.items()),thin=sum(x['ev'][n][2]<2 for x in picks.values()) if n else 0))
                    if (lo,hi) in [(85,86),(80,95)] and (n or gap==60):
                        for x in picks.values():
                            age,m,c=x['ev'].get(n,('','',''))
                            entries.append(dict(**cfg,**{key:x[key] for key in ('game','utc','id','line','p','win','pnl')},gap=age,minimum=m,prior_seconds_observed=c))
    results.sort(key=lambda r:-r['usd'])
    save(mode+'_ab_floor',results);save(mode+'_ab_floor_entries',entries)
    for k in 'AB':
        for gap in ([60] if mode=='minute' else [60,300]):
            for l,h in [(85,86),(80,95)]:
                rr=[r for r in results if (r['strategy'],r['maxgap'],r['lo'],r['hi'])==(k,gap,l,h)]
                print(mode,k,gap,l,[(r['minutes'],r['floor'],r['with_history'],r['n'],r['loss'],r['usd'],r['thin']) for r in [next(r for r in rr if not r['minutes']),max((r for r in rr if r['minutes']),key=lambda r:r['usd'] if r['n'] else -999)]])
if __name__=='__main__':simulate(sys.argv[1])
