from cross_grid import *
from baseline_b_v1.check import baseline
import datetime,collections
grid=readcsv('cross_B_grid')
assert len(grid)==len({(r['lo'],r['hi_exclusive']) for r in grid})==210
details=[];months=[]
for col in ['prior_all','prior','current']:
 data=readcsv('cross_B_'+col)
 by=collections.defaultdict(list)
 for x in data:by[x['game']].append(x)
 for r in grid:
  l,h=int(r['lo']),int(r['hi_exclusive'])
  selected=[]
  for g,events in by.items():
   pick=min((x for x in events if l*10000<=round(float(x['low'])*1e6) and round(float(x['p'])*1e6)<h*10000),default=None,key=lambda x:(int(x['t']),float(x['line'])))
   if pick:selected.append(pick)
  assert len(selected)==int(r[col+'_n']) and sum(int(x['win']) for x in selected)==int(r[col+'_wins'])
  for i,c in enumerate(['usd','plus1','plus2']):
   v=sum(int(x['win'])*1e6/(round(float(x['p'])*1e6)+10000*i)-1 for x in selected)
   assert abs(v-float(r[col+'_'+c]))<1e-6
  if (l,h)==(80,82) and col!='prior_all':
   monthly=collections.defaultdict(list)
   for x in selected:
    p=float(x['p']);y=int(x['win'])
    details.append(dict(season=col,**x,utc=datetime.datetime.fromtimestamp(int(x['t']),datetime.timezone.utc).isoformat(),proxy_usd=y/p-1,plus1=y/(p+.01)-1,plus2=y/(p+.02)-1))
    monthly[x['game'][-10:-3]].append(details[-1])
   for m,z in sorted(monthly.items()):
    months.append(dict(month=m,n=len(z),wins=sum(int(x['win']) for x in z),usd=round(sum(x['proxy_usd'] for x in z),6),plus1=round(sum(x['plus1'] for x in z),6)))
save('cross_B_80_82_entries',details);save('cross_B_80_82_months',months)
save('cross_B_both_positive',[r for r in grid if int(r['lo'])>=80 and float(r['worst_usd'])>0])
for r in grid:
 if (r['lo'],r['hi_exclusive']) in [('79','82'),('80','82'),('80','81'),('80','83'),('81','82'),('87','88'),('85','86')]:
  print(*(r[k] for k in ('lo','hi_exclusive','prior_usd','current_usd','prior_plus1','current_plus1')))
print('verified 210 x 3',len(details))

