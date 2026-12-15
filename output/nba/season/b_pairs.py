from panel_rules import *
rows=[x for x in read('trade_75') if x['quarter'] in (2,3,4) and x['left']>=360 and x['age']<=30 and 60*x['need']<=4.5*x['left']]
D={p:{x['game']:x for x in choose(rows,p,p+1,True)} for p in [84,85,86,87]}
a=D[85];out=[]
def total(z):return sum(x['pnl'] for x in z)
for p in [86,87,84]:
 b=D[p];both=a.keys()&b.keys();same={k for k in both if a[k]['id']==b[k]['id']}
 price=sum(a[k]['win']*(1/a[k]['p']-1/b[k]['p']) for k in both)
 line=sum((a[k]['win']-b[k]['win'])/b[k]['p'] for k in both)
 sample=total([a[k] for k in a.keys()-both])-total([b[k] for k in b.keys()-both])
 assert abs(price+line+sample-total(a.values())+total(b.values()))<1e-6
 print(p,len(both),len(same),[round(x,3) for x in (price,line,sample)],collections.Counter((int(a[k]['win']),int(b[k]['win'])) for k in both))
 for d in [a,b]:
  print('unique',len(d.keys()-both),sum(1-d[k]['win'] for k in d.keys()-both),round(total([d[k] for k in d.keys()-both]),2))
 for k in sorted(a.keys()|b.keys()):
  r=dict(game=k,compare=p,group='same' if k in same else 'different' if k in both else 'only85' if k in a else 'only_other')
  for key,d in [('base',a),('other',b)]:
   for f in ['utc','line','p','win','pnl']:r[key+'_'+f]=d.get(k,{}).get(f,'')
  out.append(r)
save('B85_pairs',out)
for c in (0,.01,.02):print(c,sum(x['win']/(x['p']+c)-1 for x in a.values()))
for lo,hi in [(84,88),(85,88),(85,87)]:print(lo,hi,stats(choose(rows,lo,hi,True)))
