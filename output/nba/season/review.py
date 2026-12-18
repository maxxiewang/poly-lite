from replay import *
import statistics
s=sched();g=json.load(open('chosen.json'))
def read(n):
 return [{k:v if k in ('game','utc') else float(v) for k,v in r.items()} for r in csv.DictReader(open(n+'.csv',encoding='utf-8-sig'))]
def eligible(x,rounded):
 lo,p=(round(x['low'],6),round(x['p'],6)) if rounded else (x['low'],x['p'])
 return .81<=lo<=p<.87 and x['age']<=60 and x['quarter']<=4 and x['left']>=360
def enrich(game,group):
 plays=pbp(s[game])['plays'];info=[]
 for a in plays:
  c=a['clock']['displayValue'];sec=sum(float(v)*60**i for i,v in enumerate(reversed(c.split(':'))))
  info.append((ts(a['wallclock']),(4-a['period']['number'])*720+sec,a['awayScore'],a['homeScore'],a['type']['text'].lower()))
 info.sort(key=lambda z:z[0])
 tape=[(x['timestamp'],x['price']) for x in trades(g[game]) if x['outcome']=='Over']
 for x in group:
  t=ts(x['utc']);z=[u for u in info if u[0]<t]
  _,left,a,b,_=z[-1];assert left==x['left'] and a+b==x['score']
  x.update(required=x['need']*60/left,shortfall=max(0,x['line']+.5-x['final']),away=a,home=b)
  for n in (3,5,10):
   w=[u for u in z if left<=u[1]<left+n*60]
   prev=[u for u in z if u[1]>=left+n*60]
   if prev:
    _,_,pa,pb,_=prev[-1]
    x['pts'+str(n)]=a+b-pa-pb
    x['lead'+str(n)]=a-pa if a>b else b-pb if b>a else None
   else:x['pts'+str(n)]=x['lead'+str(n)]=None
   if n==5:
    x.update(fouls=sum('foul' in u[4] and 'turnover' not in u[4] for u in w),fta=sum('free throw' in u[4] for u in w),timeouts=sum('timeout' in u[4] for u in w))
  prev=[(u,p) for u,p in tape if t-180<=u<t]
  x['jump']=round(100*(x['p']-min(p for u,p in prev)),5) if prev else None
  x['lead_change']=2*x['lead5']-x['lead10'] if x['lead10']!=None else None
  x['delta5']=x['pts5']/5-x['required'] if x['pts5']!=None else None
groups=collections.defaultdict(list)
for x in read('ticks'):
 if eligible(x,False) or eligible(x,True):groups[x['game']].append(x)
for k,v in groups.items():enrich(k,v)
def choose(fn,rounded=False):
 return [next(y for y in v if eligible(y,rounded) and fn(y)) for v in groups.values() if any(eligible(y,rounded) and fn(y) for y in v)]
allpass=lambda x:True
base=choose(allpass)
assert [(x['game'],x['utc']) for x in base]==[(x['game'],x['utc']) for x in read('entries_81_87')]
save('A_review',base);save('A_losses',[x for x in base if not x['win']])
def stats(z):
 v=sum(x['pnl'] for x in z)
 return dict(n=len(z),loss=sum(int(not x['win']) for x in z),usd=round(v,5),avg=round(v/len(z),5) if z else None)
rules={'base':allpass,'pace3':lambda x:x['pts3']!=None and x['pts3']/3>=x['required'],'pace5':lambda x:x['delta5']!=None and x['delta5']>=0,'foul':lambda x:x['fouls']>0,'ft':lambda x:x['fta']>0,'no_timeout':lambda x:x['timeouts']==0,'no_jump':lambda x:x['jump']!=None and x['jump']<10,'Q4_lead':lambda x:not(x['quarter']==4 and x['margin']>=10 and x['lead_change']!=None and x['lead_change']<0)}
for k in (8,10,12,15,18,20):rules['margin_lt'+str(k)]=lambda x,k=k:x['margin']<k
for k in (3.5,3.75,4,4.25,4.5):rules['need_le'+str(k)]=lambda x,k=k:x['required']<=k
out=[]
for name,fn in rules.items():
 for mode,z in [('first',[x for x in base if fn(x)]),('wait',choose(fn)),('rounded',choose(fn,True))]:
  out.append(dict(rule=name,mode=mode,**stats(z)))
save('A_rules',out)
for r in out[::3]:print(r['rule'],*[x['usd'] for x in out if x['rule']==r['rule']],r['n'],r['loss'])
def med(z,k):
 l=[x[k] for x in z if x[k]!=None]
 return len(l),round(statistics.median(l),3) if l else None
for k in ('margin','pts3','pts5','required','fouls','fta','timeouts','jump','lead_change'):
 print(k,*[med([x for x in base if x['win']==w],k) for w in (0,1)])
print('Q4',stats([x for x in base if x['quarter']==4]))
rb=choose(allpass,True)
save('A_normalized',rb)
for z in [base,rb]:
 for factor in (.9,.95,1,1.05,1.1):
  keep=[x for x in z if x['pts3']/3>=factor*x['required']]
  print(len(z),factor,stats(keep))
  if factor==1:
   print('excluded',[x['game'] for x in z if x not in keep and not x['win']])
   if z is rb:save('A_normalized_pace3',keep)
 for test in [lambda x:x['jump']==None,lambda x:x['jump']!=None and x['jump']>=10,lambda x:x['quarter']==4]:print(stats([x for x in z if test(x)]))
print('changed',[(x['game'],x['p'],x['win']) for x in base if x not in rb],[(x['game'],x['p'],x['win']) for x in rb if x not in base])
for x in base:
 if not x['win']:print(x['game'],x['pts3'],x['pts5'],round(x['required'],2),x['jump'],x['shortfall'])
checks=[]
for label,z in [('raw',base),('rounded',rb)]:
 for factor in (.9,.95,1,1.05,1.1):
  keep=[x for x in z if x['pts3']*x['left']>=factor*180*x['need']]
  checks.append(dict(version=label,factor=factor,**stats(keep)))
 for x in z:
  assert x['need']==x['line']+.5-x['score'] and x['age']>0
 assert len(z)==len(set(x['game'] for x in z))
save('A_sensitivity',checks)
assert stats(base)['usd']==6.2589 and stats(rb)['usd']==4.65038
print([(x['game'],x['age'],x['pts3'],x['left'],x['need']) for x in rb if not x['win'] and x['pts3']/3<x['required']])
for n in (10,20,30,60):
 z=[x for x in rb if x['age']<=n]
 print(n,stats(z),stats([x for x in z if x['pts3']/3>=x['required']]))
