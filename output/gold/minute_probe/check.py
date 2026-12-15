import threading;local=threading.local()
import requests,concurrent.futures as cf,time,json,datetime as dt,pathlib
p=pathlib.Path(__file__).parent
def get(url,name):
 f=p/(name+'.json')
 if f.exists():return json.loads(f.read_bytes())
 for i in range(5):
  try:
   if not hasattr(local,"s"):local.s=requests.Session()
   r=local.s.get(url,proxies=dict(https='http://127.0.0.1:9567'),timeout=20);r.raise_for_status();x=r.json();f.write_bytes(r.content);return x
  except Exception as e:print(name,str(e)[-70:],flush=True)
 raise ValueError(name)
base='https://gamma-api.polymarket.com/events?series_id=11307&closed=true&order=startDate&ascending=true&limit=100&offset='
with cf.ThreadPoolExecutor(6) as pool:
 ev=sum(pool.map(lambda n:get(base+str(n),'page'+str(n)),[0,100,200]),[])
 print(len(ev),ev[0]['slug'],ev[-1]['slug'],flush=True)
def ts(s):return int(dt.datetime.fromisoformat(s).timestamp())
def probe(j):
 i,k=divmod(j,2)
 e=ev[i];m=e['markets'][0];token=json.loads(m['clobTokenIds'])[k];a=ts(e['startDate']);b=ts(e['closedTime'])
 url=f'https://data-api.polymarket.com/v2/prices-history?tokenId={token}&start={a}&end={b}&bucketSeconds=60&limit=3000'
 h=get(url,str(i)+('d' if k else ''))['data'];print(i,e['slug'],len(h),str(h[:1])[:190],flush=True)
with cf.ThreadPoolExecutor(9) as pool:list(pool.map(probe,reversed(range(362))))


