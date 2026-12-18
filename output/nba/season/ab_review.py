from panel_rules import *
from statistics import median
finals={x['id']:int(x['final']) for x in csv.DictReader(open('trade_lines.csv',encoding='utf-8-sig'))}
data=read('trade')
for x in data:
 x.update(required=60*x['need']/max(1,x['left']),final=finals[x['id']],shortfall=max(0,x['line']+.5-finals[x['id']]),qleft=x['left']-(4-x['quarter'])*720)
def select(k,fn=lambda x:True,lo=85,hi=86):
 return choose([x for x in data if x['quarter'] in ((3,) if k=='A' else (2,3,4)) and fn(x)],lo,hi,True)
a,b=select('A'),select('B')
A,B=[{x['game']:x for x in z} for z in (a,b)]
assert A.keys()<=B.keys() and len(A)==130 and len(B)==212
assert stats(a)['loss']==10 and stats(b)['loss']==19
print('common',collections.Counter((int(x['win']),int(B[k]['win'])) for k,x in A.items()),'diff',sum(x['id']!=B[k]['id'] for k,x in A.items()))
print('onlyB',stats([x for k,x in B.items() if k not in A]))
save('AB_matches',[dict(game=k,a_line=A[k]['line'] if k in A else '',b_line=x['line'],a_win=A[k]['win'] if k in A else '',b_win=x['win'],b_q=x['quarter'],final=x['final']) for k,x in B.items()])
rules={'pace3':lambda x:x['pts3']>=3*x['required'],'pace5':lambda x:x['pts5']>=5*x['required'],'gap10':lambda x:x['margin']<=10,'gap15':lambda x:x['margin']<=15,'gap20':lambda x:x['margin']<=20,'need4':lambda x:x['required']<=4,'need4.5':lambda x:x['required']<=4.5,'fresh15':lambda x:x['age']<=15,'fresh30':lambda x:x['age']<=30,'first_half':lambda x:x['qleft']>360,'last_half':lambda x:x['qleft']<=360}
out=[]
for k,z in [('A',a),('B',b)]:
 losses=[x for x in z if not x['win']]
 save(k+'85_entries',z);save(k+'85_losses',losses)
 print(k,stats(z),'short',collections.Counter(x['shortfall'] for x in losses))
 for q in (2,3,4):
  for first in (True,False):
   y=[x for x in z if x['quarter']==q and (x['qleft']>360)==first]
   if y:print(q,first,stats(y))
 for f in ['margin','required','pts3','pts5','age']:
  print(f,[round(median(x[f] for x in z if x['win']==w),2) for w in (0,1)])
 for name,fn in rules.items():
  for mode,y in [('skip',[x for x in z if fn(x)]),('wait',select(k,fn))]:
   out.append(dict(strategy=k,rule=name,mode=mode,**stats(y)))
 for lo,hi in [(84,85),(86,87),(84,86),(85,87)]:
  out.append(dict(strategy=k,rule=str(lo)+'-'+str(hi),mode='wait',**stats(select(k,lo=lo,hi=hi))))
 for x in z:assert .85<=x['low']<=x['p']<.86 and x['win']==int(x['final']>x['line'])
save('AB_filters',out)
variants=[]
for k in ['A','B']:
 for label,fn in [('base',lambda x:True),('first',rules['first_half']),('first_fresh',lambda x:x['qleft']-x['age']>360 and x['age']<=30),('need45',rules['need4.5']),('combo',lambda x:x['age']<=30 and x['required']<=4.5),('first_need',lambda x:x['qleft']>360 and x['required']<=4.5)]:
  z=select(k,fn)
  assert len(z)==len(set(x['game'] for x in z))
  v=dict(strategy=k,variant=label,**stats(z),cent1=round(sum(x['win']/(x['p']+.01)-1 for x in z),3))
  for month in ('10','11','12'):v[month]=stats([x for x in z if x['game'][-5:-3]==month])['usd']
  variants.append(v)
  print(k,label,v['n'],v['loss'],round(v['usd'],2),v['cent1'],*[round(v[m],2) for m in ('10','11','12')])
  if label=='first':save(k+'85_first',z)
save('AB_variants',variants)
save('B85_combo',select('B',lambda x:x['age']<=30 and x['required']<=4.5))
