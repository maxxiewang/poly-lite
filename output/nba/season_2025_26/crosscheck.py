from extract import *
def validate(p):
 ms=p
 h=load('over'+ms[0]['id'])
 def one(m):
  count,d=h[m['id']]
  args={'conditionId':m['conditionId'],'limit':1000}
  single=collections.defaultdict(list)
  for i in range(100):
   x=fetch('single'+m['id']+'-'+str(i),'https://data-api.polymarket.com/v2/trades',**args)
   if not x:raise ValueError(m['slug'])
   for r in x['data']:
    assert r['condition_id']==m['conditionId']
    if r['outcome']=='Over':single[r['timestamp']].append(price(r['price']))
   if not x['pagination']['has_more']:break
   args['cursor']=x['pagination']['next_cursor']
  return m['slug'],count,sum(map(len,single.values())),sorted([[t,min(v),max(v)] for t,v in single.items()])==d
 return one(max(ms,key=lambda m:h[m['id']][0] if 'Over' in m['outcomes'] else -1))
if __name__=='__main__':
 bs=[v for v in batches()[::40] if pathlib.Path('over'+v[0]['id']+'.json.gz').exists()]
 with cf.ThreadPoolExecutor(2) as pool:
  for row in pool.map(validate,bs):print(row,flush=True)
