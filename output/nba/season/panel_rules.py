from full_panel import *
from itertools import groupby,combinations
def read(mode):
 return [{k:v if k in ('game','utc','id') else float(v) for k,v in r.items()} for r in csv.DictReader(open(mode+'_candidates.csv',encoding='utf-8-sig'))]
def slack(x):
 return x['pts3']*x['left']/180-x['need']
def key(x,policy):
 if policy=='cheap':return x['p'],x['line']
 if policy=='easy':return x['line'],x['p']
 if policy=='safety':return -slack(x),x['p'],x['line']
 if policy=='balance':return x['p'], -slack(x),x['line']
 raise ValueError()
def choose(data,lo=80,hi=95,clock=False,policy='easy',single=False,pace='off',maxage=60):
 out=[]
 for game,items in groupby(data,lambda x:x['game']):
  for t,ticks in groupby(items,lambda x:x['t']):
   z=[x for x in ticks if lo/100<=x['low'] and x['p']<hi/100 and (not single or x['first_line']) and (not clock or (x['age']<=maxage and x['quarter']<=4 and x['left']>=360))]
   if not z:continue
   if policy in ('safety','balance') or pace!='off':
    z=[x for x in z if x['pts3']>=0 and slack(x)>=0]
    if not z and pace=='skip':break
    if not z:continue
   r=min(z,key=lambda x:key(x,policy))
   out.append(dict(r,choices=len(z)))
   break
 return out
def stats(z):
 total=sum(x['pnl'] for x in z);n=len(z)
 return dict(n=n,loss=sum(int(not x['win']) for x in z),usd=round(total,5),avg=round(total/n,5) if n else None,multi=sum(x['choices']>1 for x in z))
def compare(mode,data):
 results=[];entries=[]
 for name,lo,hi,clock,pace in [('original',80,95,False,'off'),('six',80,95,True,'off'),('A',81,87,True,'off'),('B',81,95,True,'off'),('A_skip',81,87,True,'skip'),('A_wait',81,87,True,'wait')]:
  for policy in ('single','easy','cheap','safety','balance'):
   if policy in ('safety','balance') and name not in ('six','A'):continue
   z=choose(data,lo,hi,clock,policy if policy!='single' else 'easy',policy=='single',pace)
   assert len(z)==len(set(x['game'] for x in z))
   assert all(lo/100<=x['low']<=x['p']<hi/100 and x['score']<x['line'] and x['age']>0 for x in z)
   results.append(dict(rule=name,policy=policy,**stats(z)))
   entries.extend(dict(rule=name,policy=policy,**x) for x in z)
   if mode=='trade' and name=='A' and policy=='single':
    old=list(csv.DictReader(open('A_normalized.csv',encoding='utf-8-sig')))
    assert {(x['game'],x['utc']) for x in z}=={(x['game'],x['utc']) for x in old}
 save(mode+'_results',results);save(mode+'_entries',entries)
 for r in results:print(*r.values())
if __name__=='__main__':compare(sys.argv[1],read(sys.argv[1]))
