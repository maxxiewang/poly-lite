from replay import *
import itertools,statistics
rows=[{k:v if k in ('game','utc') else float(v) for k,v in r.items()} for r in csv.DictReader(open('ticks.csv',encoding='utf-8-sig'))]
def pick(lo=80,hi=95,f='all',age=99999):
 d={}
 for x in rows:
  if x['game'] in d or x['low']<lo/100 or x['p']>=hi/100:continue
  if f!='all' and (x['age']>age or x['quarter']>4):continue
  if f=='Q4' and x['quarter']!=4:continue
  if f=='before4' and x['quarter']>=4:continue
  if f=='last6' and not 0<x['left']<=360:continue
  if f=='close' and x['margin']>10:continue
  if f=='pace' and (x['left']<=0 or x['points5']*x['left']<300*x['need']):continue
  if f=='slow' and (x['left']<=0 or x['points5']<0 or x['points5']*x['left']>=300*x['need']):continue
  if f=='early' and x['left']<360:continue
  d[x['game']]=x
 return d
def stats(z):
 n=len(z);v=sum(x['pnl'] for x in z.values())
 return dict(n=n,loss=sum(1-int(x['win']) for x in z.values()),total=round(v,5),avg=round(v/n,5) if n else None)
base=pick()
old={r['game']:r for r in csv.DictReader(open('signals.csv',encoding='utf-8-sig')) if r['window']=='0'}
assert set(base)==set(old) and all(x['utc']==old[k]['utc'] and x['p']==float(old[k]['price']) for k,x in base.items())
save('losses',[x for x in base.values() if not x['win']])
grid=[]
for l,h in itertools.combinations(range(80,96),2):
 for f in ('all','Q4','before4','last6','early','close','pace','slow'):
  z=pick(l,h,f,60)
  grid.append(dict(lo=l,hi=h,rule=f,**stats(z)))
  if (l,h)==(80,95):print(f,stats(z))
grid.sort(key=lambda r:-r['total']);save('grid',grid)
for z in [grid,[r for r in grid if r['rule']=='all'],[r for r in grid if r['hi']==95 and r['rule']=='all']]:print(z[:2])
for l,h in [(81,87),(81,95)]:
 z=pick(l,h,'early',60);save(f'entries_{l}_{h}',list(z.values()))
 print(l,h,'removed',stats({k:x for k,x in base.items() if k not in z}))
 for month in ('10','11','12'):print(month,stats({k:x for k,x in z.items() if k[-5:-3]==month}))
 print('age',[(a,stats(pick(l,h,'early',a))['total']) for a in (15,30,60,120)])
 print('cost',[round(sum(x['win']/(x['p']+c)-1 for x in z.values() if x['p']+c<.95),3) for c in (.01,.02,.03)])
 print([(a,b,stats(pick(a,b,'early',60))['total']) for a,b in [(80,h),(82,h),(l,h-1)]])
for field in ('margin','points5','age','left'):
 print(field,[statistics.median(x[field] for x in base.values() if x['win']==w) for w in (0,1)])
print('80',stats({k:x for k,x in base.items() if x['low']<.81}))
print('late',stats({k:x for k,x in base.items() if x['left']<360}))
print('short',collections.Counter(int(x['line']+0.5-x['final']) for x in base.values() if not x['win']))
for h in (87,95):
 z=pick(81,h,'early',60)
 print(h,stats({k:x for k,x in base.items() if k not in z}))
 for buffer in (0,30,60):
  temp={}
  for x in rows:
   if x['low']>=.81 and x['p']<h/100 and x['age']<=60 and x['left']-x['age']>=360+buffer and x['quarter']<=4:temp.setdefault(x['game'],x)
  print(buffer,stats(temp))
assert len(grid)==960 and len(base)==152
assert all(.80<=x['low']<=x['p']<.95 and x['age']>0 and x['need']>0 for x in rows)
