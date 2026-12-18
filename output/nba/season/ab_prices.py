from panel_rules import *
data=read('trade_75')
out=[]
for k in ('A','B'):
 rows=[x for x in data if (x['quarter']==3 and x['left']>1080 if k=='A' else x['quarter'] in (2,3,4) and x['left']>=360 and x['age']<=30 and 60*x['need']<=4.5*x['left'])]
 for label in ('one','cap95'):
  for lo in range(75,95):
   hi=lo+1 if label=='one' else 95
   z=choose(rows,lo,hi,True)
   assert len(set(x['game'] for x in z))==len(z) and all(lo/100<=x['low']<=x['p']<hi/100 for x in z)
   if label=='one' and lo==85:
    old=list(csv.DictReader(open('A85_first.csv' if k=='A' else 'B85_combo.csv',encoding='utf-8-sig')))
    assert {(x['game'],x['utc'],str(x['line'])) for x in z}=={(x['game'],x['utc'],x['line']) for x in old}
   out.append(dict(strategy=k,band=label,lo=lo,hi=hi,**stats(z)))
  t=sorted(out[-20:],key=lambda r:-r['usd'])
  print(k,label,[(r['lo'],r['n'],r['loss'],round(r['usd'],2),round(r['avg'] or 0,4)) for r in t if r['lo'] in (75,80,84,85,86,90) or r in t[:3]])
save('AB_price75',out)
