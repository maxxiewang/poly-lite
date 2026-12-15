"""Offline cross-season B grid, run from this directory. No baseline writes."""
from extract import readcsv,load,batches,save
from baseline_b_v1.check import baseline
import bisect,itertools,math
def eligible(q,s,age,n):
    return q in (2,3,4) and s>=360 and 0<age<=30 and 0<n*60<=4.5*s
def old():
    clock=load('clock')
    games={r['game']:r for r in readcsv('coverage') if r['status'] in ('entry','no_signal')}
    times={g:[v[0] for v in clock[g]] for g in games}
    lines={m['id']:m for m in readcsv('lines') if m['game'] in games}
    for batch in batches():
        for mid,(_,ticks) in load('over'+batch[0]['id']).items():
            if mid not in lines:continue
            m=lines[mid];g=m['game'];l=float(m['line'])
            a,b=int(m['start']),int(m['stop'])
            for t,low,p in ticks:
                if not (a<=t<b and .75<=low<=p<.95):continue
                j=bisect.bisect_left(times[g],t)-1
                if j<0:continue
                u,q,s,total,_=clock[g][j]
                if eligible(q,s,t-u,l+.5-total):
                    yield (g,t,l,mid,low,p,int(m['win']),games[g]['phase'])
def current():
    for r in readcsv('../season/trade_75_candidates'):
        if eligible(*[float(r[k]) for k in ('quarter','left','age','need')]):
            yield (r['game'],int(float(r['t'])),float(r['line']),r['id'],float(r['low']),float(r['p']),int(float(r['win'])),'regular')
def select(z,lo,hi):
    picks={}
    for x in z:
        if lo/100<=x[4]<=x[5]<hi/100:picks.setdefault(x[0],x)
    return list(picks.values())
def metrics(z):
    n=len(z);w=sum(x[6] for x in z)
    pnls=[math.fsum(x[6]/(x[5]+c/100)-1 for x in z) for c in range(3)]
    return dict(n=n,wins=w,win_pct=round(100*w/n,3),usd=round(pnls[0],6),avg=round(pnls[0]/n,6),plus1=round(pnls[1],6),plus2=round(pnls[2],6))
def run():
    allold=sorted(old());curr=sorted(current())
    sets={'prior':[x for x in allold if x[7]=='regular'],'current':curr,'prior_all':allold}
    for z,ref in [(allold,readcsv('B_entries')),(curr,baseline())]:
        assert {(x[0],x[1],x[3],x[5],x[6]) for x in select(z,85,86)}=={(x['game'],int(float(x['t'])),x['id'],float(x['p']),int(float(x['win']))) for x in ref}
    grid={}
    for lo,hi in itertools.combinations(range(75,96),2):
        r=dict(lo=lo,hi_exclusive=hi)
        for name,z in sets.items():
            d=metrics(select(z,lo,hi))
            r.update({name+'_'+k:v for k,v in d.items()})
        for c in ('usd','plus1','plus2'):
            r['worst_'+c]=min(r['prior_'+c],r['current_'+c])
        grid[lo,hi]=r
    for (l,h),r in grid.items():
        adj=[grid[k] for k in [(l-1,h),(l+1,h),(l,h-1),(l,h+1)] if k in grid]
        r['neighbors']=len(adj)
        for c in ('usd','plus1','plus2'):
            r['neighbors_positive_'+c]=sum(a['worst_'+c]>0 for a in adj)
            r['local_min_'+c]=min(a['worst_'+c] for a in adj+[r])
    out=sorted(grid.values(),key=lambda r:-r['worst_usd'])
    save('cross_B_grid',out)
    for lower in (80,75):
        sub=[r for r in out if r['lo']>=lower]
        print(lower,len(sub),[sum(r['worst_'+c]>0 for r in sub) for c in ('usd','plus1','plus2')],[sum(r['local_min_'+c]>0 for r in sub) for c in ('usd','plus1','plus2')])
        for r in sub[:4]:print(*[r[k] for k in ('lo','hi_exclusive','prior_usd','current_usd','worst_plus1','worst_plus2','local_min_usd')])
    for key,z in sets.items():
        save('cross_B_'+key,[dict(zip(('game','t','line','id','low','p','win','phase'),x)) for x in z])
if __name__=='__main__':run()
