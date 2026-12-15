import sys,collections
sys.path.insert(0,'../over_audit')
from probe import *
def gamma(d):
 out=[]
 for i in range(21):
  h=fetch(f'g{d}-{i}','https://gamma-api.polymarket.com/markets',tag_id=745,sports_market_types='totals',closed='true',order='id',ascending='true',limit=100,offset=100*i,end_date_min=str(d)+'T00:00:00Z',end_date_max=str(d+dt.timedelta(days=4))+'T00:00:00Z')
  assert h!=None
  out+=h
  if len(h)<100:return out
 raise ValueError(d)
def trades(m):
 args=dict(conditionId=m['conditionId'],limit=1000)
 out=[]
 for i in range(100):
  h=fetch(f't{m["id"]}-{i}','https://data-api.polymarket.com/v2/trades',**args)
  if h is None:return None
  out+=h['data']
  if not h['pagination']['has_more']:return out
  args['cursor']=h['pagination']['next_cursor']
 raise ValueError()
def games():
 with cf.ThreadPoolExecutor(9) as pool:
  rows=sum(pool.map(gamma,[dt.date(2026,10,20)+dt.timedelta(days=i) for i in range(0,57,4)]),[])
 groups=collections.defaultdict(dict)
 for m in rows:
  slug=m['slug'].split('-total-')[0]
  if re.fullmatch(r'nba-[a-z]+-[a-z]+-2026-\d\d-\d\d-total-\d+pt5',m['slug']) and '2026-10-20'<=slug[-10:]<='2026-12-14' and m.get('gameStartTime') and ts(m['createdAt'])<=ts(m['gameStartTime']):
   groups[slug][m['id']]=m
 return {k:min(v.values(),key=lambda m:(m['createdAt'],int(m['id']))) for k,v in groups.items()}
if __name__=='__main__':
 gs=games();print(len(gs),flush=True);json.dump(gs,open('chosen.json','w'))
 with cf.ThreadPoolExecutor(10) as pool:
  for i,h in enumerate(pool.map(trades,gs.values())):
   if i%100==0:print(i,len(h or []),flush=True)
