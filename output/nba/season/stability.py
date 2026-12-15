from panel_rules import *
def test(mode):
 rows=read(mode);byid=collections.defaultdict(list)
 for x in rows:byid[x['id']].append(x)
 md={m['id']:m for m in json.load(open('all_lines.json'))}
 for r in csv.DictReader(open(mode+'_lines.csv',encoding='utf-8-sig')):
  i=r['id']
  if i not in byid:continue
  a,b=int(r['start']),int(r['stop'])
  if mode=='minute':
   ticks=[(x['timestamp']+60,price(x['price'])) for x in loadfile('../over_audit/'+i)['data'] if x['resolution_seconds']==60 and a<=x['timestamp'] and x['timestamp']+60<b]
  else:ticks=[(t,p) for t,p in tape(md[i]) if a<=t<b]
  ticks.sort();times=[t for t,p in ticks]
  for x in byid[i]:
   j=bisect.bisect_left(times,x['t'])
   for age in [60,300]:
    k=j
    while k and ticks[k-1][1]>=.65 and times[k]-times[k-1]<=age:k-=1
    # A mixed-price second at the left edge cannot certify stability.
    x[str(age)]=times[j]-times[k] if not k or times[k-1]<times[k] else times[j]-times[bisect.bisect_right(times,times[k])] if times[k]<times[j] else 0
 results=[];signals=[]
 for lo,hi in [(80,95),(81,87)]:
  for age in ([60] if mode=='minute' else [60,300]):
   for n in (0,3,5,10,15,30,60):
    if not n and age==300:continue
    z=choose([x for x in rows if x[str(age)]>=60*n],lo,hi,True)
    results.append(dict(lo=lo,hi=hi,window=n,gap=age,**stats(z)))
    signals.extend(dict(lo=lo,hi=hi,window=n,gap=age,**x) for x in z)
    assert len(z)==len(set(x['game'] for x in z))
 save(mode+'_stability',results);save(mode+'_stable_entries',signals)
 for r in results:print(*r.values())
if __name__=='__main__':test(sys.argv[1])
