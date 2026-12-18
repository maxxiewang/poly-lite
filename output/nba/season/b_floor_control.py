from ab_floor import *
z=[x for x in pool('trade') if x['quarter'] in (2,3,4) and x['left']>=360 and x['age']<=30 and 60*x['need']<=4.5*x['left']]
runs={}
for label,f in [('baseline',-1),('history_only',0),('floor65',.65)]:
 d={}
 for x in z:
  age,m,c=x['ev'][10]
  if f<0 or age<=300 and m>=f:d.setdefault(x['game'],x)
 runs[label]=d
out=[]
for label,d in runs.items():
 for subset in ['all','matched']:
  v=[x for k,x in d.items() if subset=='all' or k in runs['floor65']]
  out.append(dict(rule=label,sample=subset,n=len(v),loss=int(sum(1-x['win'] for x in v)),usd=round(sum(x['pnl'] for x in v),6)))
assert [x['n'] for x in out]==[342,91,122,91,91,91]
save('B_floor_control',out)
