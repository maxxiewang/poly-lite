"""Offline A/B liquidity replay. Run from output/nba/season."""
import collections,csv,json,bisect
from panel_rules import read, save, loadfile
WINDOWS=(5,10,15)
LIMITS={'fills':(2,3,5,10,15,20,30),'dollars':(10,25,50,100,250,500,1000),'gap':(60,120,180,240,300),'seconds':(2,3,5,10,15,20,30)}
def history(times,amounts,t,start,w):
    left=t-60*w
    if left<start:return (-1,-1,-1,None)
    j=bisect.bisect_left(times,t)
    i=bisect.bisect_left(times,left)
    k=bisect.bisect_right(times,left)-1
    # Require an anchor at/before the beginning, as in ab_floor.py.
    gap=max(b-a for a,b in zip(times[k:j],times[k+1:j]+[t])) if k>=0 else None
    return j-i,round(sum(amounts[i:j]),8),len(set(times[i:j])),gap
def enrich():
    rows=read('trade')
    by=collections.defaultdict(list)
    for x in rows:by[x['id']].append(x)
    meta={m['id']:m for m in json.load(open('all_lines.json'))}
    for r in csv.DictReader(open('trade_lines.csv',encoding='utf-8-sig')):
        mid=r['id']
        if mid not in by:continue
        start,stop=int(r['start']),int(r['stop'])
        tape=[]
        for page in range(100):
            h=loadfile(f't{mid}-{page}')
            for e in h['data']:
                assert e['condition_id']==meta[mid]['conditionId']
                if e['outcome']=='Over' and start<=e['timestamp']<stop:
                    tape.append((e['timestamp'],e['size']*e['price']))
            if not h['pagination']['has_more']:break
        assert not h['pagination']['has_more']
        tape.sort()
        times=[v[0] for v in tape];amounts=[v[1] for v in tape]
        for x in by[mid]:
            t=int(x['t'])
            assert t in times
            for w in WINDOWS:
                for f,v in zip(('fills','dollars','seconds','gap'),history(times,amounts,t,start,w)):
                    x[f+str(w)]=v
    assert rows==sorted(rows,key=lambda r:(r['game'],r['t'],r['line']))
    save('activity_input',rows)
    return rows
def summary(d):
    n=len(d);net=sum(x['pnl'] for x in d.values())
    return dict(n=n,loss=sum(int(not x['win']) for x in d.values()),usd=round(net,5),avg=round(net/n,5) if n else None)
def simulate(rows):
    grid=[];entries=[]
    for k in 'AB':
        z=[x for x in rows if (x['quarter']==3 and x['left']>1080 and x['age']<=60 if k=='A' else x['quarter'] in (2,3,4) and x['left']>=360 and x['age']<=30 and 60*x['need']<=4.5*x['left'])]
        for lo,hi in [(80,95),(85,86)]:
            q=[x for x in z if x['low']>=lo/100 and x['p']<hi/100]
            base={}
            for x in q:base.setdefault(x['game'],x)
            if lo==85:
                old=csv.DictReader(open('A85_first.csv' if k=='A' else 'B85_combo.csv',encoding='utf-8-sig'))
                assert {(x['game'],x['utc'],x['id']) for x in old}=={(g,x['utc'],x['id']) for g,x in base.items()}
            for w,f,limit in [(0,'base',0)]+[(w,f,l) for w in WINDOWS for f in LIMITS for l in LIMITS[f]]:
                d={}
                for x in q:
                    if f!='base':
                        v=x[f+str(w)]
                        if v is None or (v>limit if f=='gap' else v<limit):continue
                    d.setdefault(x['game'],x)
                cfg=dict(strategy=k,lo=lo,hi=hi,window=w,feature=f,threshold=limit)
                ref={g:base[g] for g in d}
                fixed={g:x for g,x in d.items() if x is base[g]}
                r=summary(d)
                grid.append(dict(**cfg,**r,matched_usd=summary(ref)['usd'],delta=round(r['usd']-summary(ref)['usd'],5),changed_line=sum(x['id']!=base[g]['id'] for g,x in d.items()),skip_n=len(fixed),skip_usd=summary(fixed)['usd'],plus1c=round(sum(x['win']/(x['p']+.01)-1 for x in d.values()),5)))
                entries.extend(dict(**cfg,**{key:x[key] for key in ('game','utc','id','line','p','win','pnl')},value=x.get(f+str(w)),original_pnl=base[g]['pnl']) for g,x in d.items())
    grid.sort(key=lambda x:-x['usd']);save('activity_grid',grid);save('activity_entries',entries)
    for k in 'AB':
        for lo in (80,85):
            for f in ('base','fills','seconds','dollars','gap'):
                r=next(x for x in grid if x['strategy']==k and x['lo']==lo and x['feature']==f and x['n'])
                print(k,lo,f,*[r[key] for key in ('window','threshold','n','loss','usd','matched_usd','skip_usd')])
if __name__=='__main__':simulate(enrich())
