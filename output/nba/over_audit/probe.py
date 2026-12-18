import requests,json,threading,concurrent.futures as cf,datetime as dt,time,pathlib,gzip,re,os
local=threading.local()
def fetch(name,url,**params):
 f=pathlib.Path(name+'.json.gz')
 if f.exists():return json.loads(gzip.decompress(f.read_bytes()))
 for j in range(6):
  try:
   if not hasattr(local,'s'):
    local.s=requests.Session();local.s.proxies={'https':os.environ['NBA_PROXY']} if os.getenv('NBA_PROXY') else {}
   r=local.s.get(url,params=params,timeout=22);r.raise_for_status();x=r.json();f.write_bytes(gzip.compress(r.content,1));return x
  except Exception as ex:
   if j==5: print(name,str(ex)[-160:],flush=True);return None
   time.sleep(j+0.5)
def page(i):
 return fetch('page'+str(i),'https://gamma-api.polymarket.com/markets',tag_id=745,sports_market_types='totals',closed='true',order='id',ascending='true' if i>=21 else 'false',limit=100,offset=100*(i%21),end_date_min='2026-12-01T00:00:00Z',end_date_max='2026-12-15T12:00:00Z')
def ts(t):return int(dt.datetime.fromisoformat(t).timestamp())
def hist(m):
 a=ts(m['gameStartTime']);b=ts(m['closedTime'])
 if b<=a:return []
 return fetch(m['id'],'https://data-api.polymarket.com/v2/prices-history',tokenId=json.loads(m['clobTokenIds'])[json.loads(m['outcomes']).index('Over')],start=a,end=b,bucketSeconds=60,limit=3000)
if __name__=='__main__':
 with cf.ThreadPoolExecutor(10) as pool:
  rows=[]
  for i in range(0,42,7):
   pages=list(pool.map(page,range(i,i+7)));rows+=sum(pages,[])
   if len(pages[-1])<100 or len(set(m["id"] for m in rows))<len(rows):break
  ms={m['id']:m for m in rows if re.fullmatch(r'nba-[a-z]+-[a-z]+-2026-12-\d\d-total-\d+pt5',m['slug']) and m.get('gameStartTime') and m.get('closedTime')}
  print(len(rows),len(ms),flush=True)
  json.dump(list(ms.values()),open("markets.json","w"));list(pool.map(hist,sorted(ms.values(),key=lambda m:m["gameStartTime"],reverse=True)))


