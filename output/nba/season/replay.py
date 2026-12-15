from scores import *
import csv,bisect
def save(name,rows):
 with open(name+'.csv','w',encoding='utf-8-sig',newline='') as f:
  w=csv.DictWriter(f,fieldnames=rows[0]);w.writeheader();w.writerows(rows)
def run(minute=False):
 g=json.load(open('chosen.json'));s=sched();assert s.keys()==g.keys()
 signals=[];audit=[];wins=[0,3,5,10,15,30,60]
 for game,m in g.items():
  line=float(m['slug'].split('-')[-1].replace('pt','.'))
  y=int(json.loads(m['outcomePrices'])[json.loads(m['outcomes']).index('Over')])
  r=dict(game=game,market=m['slug'],line=line,winner=y,status='missing_pbp',over_ticks=0,band_ticks=0)
  audit.append(r)
  plays=pbp(s[game]).get('plays',[])
  if not plays or not all(x.get('wallclock') for x in plays):continue
  totals=[(ts(x['wallclock']),x['awayScore']+x['homeScore']) for x in plays]
  if plays[-1]['period']['number']<4 or (totals[-1][1]>line)!=y or totals[-1][1]!=sum(map(int,m['events'][0]['score'].split('-'))):
   r['status']='score_mismatch';continue
  start=totals[0][0];stop=min([ts(m['closedTime']),totals[-1][0]]+[t for t,v in totals if v>line])
  if stop<=start:r['status']='bad_clock';continue
  ticks=collections.defaultdict(list)
  if minute:
   path=pathlib.Path('../over_audit/'+m['id']+'.json.gz')
   if not path.exists():r['status']='outside_archive';continue
   for x in json.loads(gzip.decompress(path.read_bytes()))['data']:
    t=x['timestamp']+60
    if x['resolution_seconds']==60 and start<=t-60 and t<stop:ticks[t].append(x['price'])
  for x in ([] if minute else trades(m)):
   assert x['condition_id']==m['conditionId']
   if x['outcome']=='Over' and start<=x['timestamp']<stop:ticks[x['timestamp']].append(x['price'])
  times=sorted(ticks);r['over_ticks']=len(times);r['status']='observed' if times else 'no_over'
  seen=set()
  for i,t in enumerate(times):
   p=max(ticks[t])
   if not .80<=min(ticks[t])<=p<.95:continue
   r['band_ticks']+=1
   for n in wins:
    j=bisect.bisect_right(times,t-60*n)-1
    if j<0 or any(min(ticks[u])<.65 for u in times[j:i]):continue
    gap=max((times[k]-times[k-1] for k in range(j+1,i+1)),default=0)
    for age in (([60] if minute else [60,300]) if n else [0]):
     if gap>age or (n,age) in seen:continue
     seen.add((n,age))
     signals.append(dict(game=game,line=line,window=n,max_gap=age,utc=dt.datetime.fromtimestamp(t,dt.timezone.utc).isoformat(),elapsed_s=t-start,price=p,win=y,proxy_usd=y/p-1))
 prefix='minute_' if minute else ''
 save(prefix+'audit',audit);save(prefix+'signals',signals)
 print(collections.Counter(r['status'] for r in audit),sum(bool(r['band_ticks']) for r in audit))
 summary=[]
 for n,age in sorted(set((x['window'],x['max_gap']) for x in signals)):
  z=[x for x in signals if (x['window'],x['max_gap'])==(n,age)]
  total=sum(x['proxy_usd'] for x in z)
  summary.append(dict(window=n,max_gap=age,count=len(z),wins=sum(x['win'] for x in z),total=round(total,4),mean=round(total/len(z),4)))
  print(*summary[-1].values())
 save(prefix+'summary',summary)
if __name__=='__main__':run();run(True)

