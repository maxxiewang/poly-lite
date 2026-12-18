from probe import *
import collections,csv
rows=[]
for m in json.load(open('markets.json')):
 f=pathlib.Path(m['id']+'.json.gz')
 assert f.exists(),f
 h=json.loads(gzip.decompress(f.read_bytes()))
 assert not h['pagination']['has_more']
 a,b=ts(m['gameStartTime']),ts(m['closedTime'])
 d={x['timestamp']:x['price'] for x in h['data'] if x['resolution_seconds']==60 and a<=x['timestamp']<b}
 band=[t for t,v in d.items() if .8<=v<.95]
 name=m['slug'].split('-total-')[0]
 r=dict(market_id=m['id'],game=name,line=m['slug'].split('-')[-1],minutes=len(d),first_utc=dt.datetime.fromtimestamp(min(d),dt.timezone.utc).isoformat() if d else '',band=len(band))
 for n in (5,10,15,30,60):
  r['window'+str(n)]=sum(all(t-i*60 in d for i in range(1,n+1)) for t in band)
  r['floor'+str(n)]=sum(all(d.get(t-i*60,-1)>=.65 for i in range(1,n+1)) for t in band)
 rows.append(r)
with open('coverage.csv','w',newline='') as f:
 w=csv.DictWriter(f,fieldnames=rows[0]);w.writeheader();w.writerows(rows)
print(len(rows),len(set(r['game'] for r in rows)),min((r['first_utc'] for r in rows if r['minutes']),default=None))
for key in list(rows[0])[3:]:
 if key=='first_utc':continue
 s=[r for r in rows if r[key]];print(key,len(s),len(set(r['game'] for r in s)),sum(r[key] for r in s))
print(collections.Counter(r['game'][-5:] for r in rows if r['minutes']))

