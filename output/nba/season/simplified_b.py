from full_panel import *
from baseline_b_v1.check import baseline
def replay():
    sch=sched()
    markets={m['id']:m for m in json.load(open('all_lines.json'))}
    games={};events=[]
    for r in csv.DictReader(open('trade_lines.csv',encoding='utf-8-sig')):
        if r['status']=='score_conflict':continue
        game=r['game'];mid=r['id'];line=float(r['line'])
        if game not in games:
            info=game_info(sch[game])[3]
            games[game]=([x[0] for x in info],info)
        times,info=games[game]
        ticks=collections.defaultdict(list)
        for t,p in tape(markets[mid]):ticks[t].append(p)
        for t,v in ticks.items():
            if not .85<=min(v)<=max(v)<.86:continue
            j=bisect.bisect_left(times,t)-1
            if j<0:continue
            u,q,left,total,_=info[j]
            if q not in (2,3,4) or left<360:continue
            y=int(r['win']);p=max(v)
            events.append(dict(game=game,id=mid,line=line,t=t,utc=dt.datetime.fromtimestamp(t,dt.timezone.utc).isoformat(),quarter=q,left=left,p=p,win=y,pnl=y/p-1,age=t-u,pressure=60*(line+.5-total)/left,crossed=any(x[0]<=t and x[3]>line for x in info),valid=int(r['start'])<=t<int(r['stop'])))
    events.sort(key=lambda x:(x['game'],x['t'],x['line']))
    assert len(games)==368
    save('simplified_candidates',events)
    return events
def stats(d):
    n=len(d);net=sum(x['pnl'] for x in d.values())
    return dict(n=n,loss=sum(1-x['win'] for x in d.values()),usd=round(net,6),avg=round(net/n,6) if n else 0)
def compare(events):
    runs={};summary=[]
    for flags in ['456','56','46','45','6','5','4','']:
        picks={}
        for x in events:
            if '4' in flags and x['pressure']>4.5:continue
            if '5' in flags and x['age']>30:continue
            if '6' in flags and not x['valid']:continue
            picks.setdefault(x['game'],x)
        runs[flags]=picks
        summary.append(dict(retained=flags or 'none',**stats(picks)))
        print(flags,stats(picks))
    old=runs['456'];new=runs['']
    assert {(g,x['id'],x['t']) for g,x in old.items()}=={(x['game'],x['id'],int(float(x['t']))) for x in baseline()}
    assert old.keys()<=new.keys()
    for g,x in new.items():
        x['change']='new' if g not in old else 'same' if x['t']==old[g]['t'] and x['id']==old[g]['id'] else 'replaced'
    for label in ('same','replaced','new'):
        print(label,stats({g:x for g,x in new.items() if x['change']==label}),stats({g:x for g,x in old.items() if new[g]['change']==label}))
    print('crossed,stale,pressure',sum(x['crossed'] for x in new.values()),sum(x['age']>30 for x in new.values()),sum(x['pressure']>4.5 for x in new.values()))
    save('simplified_B',list(new.values()));save('simplified_compare',summary)
if __name__=='__main__':compare(replay())
