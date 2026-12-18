from activity import *
from math import isclose
assert history([0,120,299,300,300],[5,7,10,100,100],300,0,5)==(3,22,3,179)
assert history([1,299,300],[5,10,7],300,0,5)[3] is None
def load(n):return list(csv.DictReader(open('activity_'+n+'.csv',encoding='utf-8-sig')))
grid=load('grid');e=load('entries')
def key(x):return tuple(x[k] for k in ('strategy','lo','window','feature','threshold'))
groups=collections.defaultdict(list)
for x in e:
 assert float(x['lo'])/100<=float(x['p'])<float(x['hi'])/100
 if x['feature']!='base':assert (float(x['value'])<=int(x['threshold']) if x['feature']=='gap' else float(x['value'])>=int(x['threshold']))
 groups[key(x)].append(x)
assert len(grid)==316
for r in grid:
 z=groups[key(r)]
 assert len(z)==len(set(x['game'] for x in z))==int(r['n'])
 assert abs(sum(float(x['win'])/float(x['p'])-1 for x in z)-float(r['usd']))<.00001
 if r['lo']=='80' and ((r['strategy']=='B' and r['feature']=='fills' and (r['window']=='10' or r['threshold']=='3')) or (r['strategy']=='A' and r['feature']=='dollars' and r['window']=='5')):
  print(key(r),r['n'],r['usd'],r['plus1c'])
inputs={(x['game'],x['utc'],x['id']):x for x in load('input')}
for k,w,f,l in [('B','10','fills','3'),('A','5','dollars','500')]:
 z=groups[(k,'80',w,f,l)]
 save('activity_'+k+'_selected',z)
 print(k,[(m,round(sum(float(x['pnl']) for x in z if x['game'][-5:-3]==m),2)) for m in ('10','11','12')])
 print('active seconds < 3',sum(int(inputs[x['game'],x['utc'],x['id']]['seconds'+w])<3 for x in z))
 print('excluded',round(sum(float(x['pnl']) for x in groups[(k,'80','0','base','0')] if x['game'] not in {y['game'] for y in z}),3))
print('verified',len(grid),len(e))
