from download import *
def directory():
 s=json.load(open('schedule.json'))
 rows=meta()
 ms=[{k:m.get(k) for k in ('id','slug','closedTime','createdAt','gameStartTime','conditionId','outcomes','outcomePrices')}|dict(score=m['events'][0].get('score')) for m in rows.values()]
 json.dump(ms,open('markets.json','w'))
 games={m['slug'].split('-total-')[0] for m in ms}
 print(len(ms),len(games),len(s.keys()-games),len(games-s.keys()),sum(not m['score'] for m in ms))
 print(sorted(s.keys()-games)[:12],sorted(games-s.keys())[:12])
 print(collections.Counter(m['outcomePrices'] for m in ms).most_common(4),collections.Counter(m['outcomes'] for m in ms).most_common(4))
 print([m['slug'] for m in ms if not re.fullmatch(r'nba-[a-z]+-[a-z]+-20\d\d-\d\d-\d\d-total-\d+pt5',m['slug'])][:8])
 return ms
def batch(ms):
 ids=[m['conditionId'] for m in ms]
 args=dict(conditionId=','.join(ids),limit=1000)
 for i in range(200):
  name='b'+ms[0]['id']+'-'+str(i)
  if not pathlib.Path(name+'.json.gz').exists():time.sleep(.42)
  h=fetch(name,'https://data-api.polymarket.com/v2/trades',**args)
  if h is None:return name
  assert all(x['condition_id'] in ids for x in h['data'])
  if not h['pagination']['has_more']:return
  args['cursor']=h['pagination']['next_cursor']
 raise ValueError(name)
if __name__=='__main__':
 ms=directory()
 with cf.ThreadPoolExecutor(6) as pool:
  for i,res in enumerate(pool.map(batch,[ms[j:j+15] for j in range(0,len(ms),15)])):
   if i%200==0 or res:print(i,res,flush=True)
