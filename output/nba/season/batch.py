from season import *
def batch(ms):
 ids={m['conditionId']:m['id'] for m in ms}
 if all(pathlib.Path('t'+i+'-0.json.gz').exists() for i in ids.values()):return
 args=dict(conditionId=','.join(ids),limit=1000)
 rows={i:[] for i in ids}
 for i in range(100):
  time.sleep(.45)
  h=fetch(f'b{ms[0]["id"]}-{len(ms)}-{i}','https://data-api.polymarket.com/v2/trades',**args)
  if h is None:raise ValueError(ms[0]['id'])
  for x in h['data']:rows[x['condition_id']].append(x)
  if not h['pagination']['has_more']:break
  args['cursor']=h['pagination']['next_cursor']
 else:raise ValueError('pages')
 for c,id in ids.items():
  p=pathlib.Path('t'+id+'-0.json.gz')
  if p.exists():
   old=trades({'id':id,'conditionId':c})
   assert len(old)==len(rows[c]),(id,len(old),len(rows[c]))
  else:
   x={'data':rows[c],'pagination':{'has_more':False},'derived_from_batch':ms[0]['id']}
   p.write_bytes(gzip.compress(json.dumps(x).encode(),1))
if __name__=='__main__':
 from collect_lines import markets
 ms=markets();json.dump(ms,open('all_lines.json','w'))
 with cf.ThreadPoolExecutor(5) as pool:
  for i,_ in enumerate(pool.map(batch,[ms[i:i+15] for i in range(0,len(ms),15)])):
   if i%100==0:print(i,flush=True)

