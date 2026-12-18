from replay import *
for prefix in ('','minute_'):
 def read(name):return list(csv.DictReader(open(prefix+name+'.csv',encoding='utf-8-sig')))
 a=read('audit');h=read('signals')
 assert len(a)==len(set(r['game'] for r in a))==381
 assert len(h)==len(set((r['game'],r['window'],r['max_gap']) for r in h))
 for r in h:
  p=float(r['price'])
  assert .8<=p<.95 and abs(int(r['win'])/p-1-float(r['proxy_usd']))<1e-9
 for r in read('summary'):
  z=[x for x in h if (x['window'],x['max_gap'])==(r['window'],r['max_gap'])]
  assert len(z)==int(r['count']) and round(sum(float(x['proxy_usd']) for x in z),4)==float(r['total'])
 print(prefix,len(h),'OK')
