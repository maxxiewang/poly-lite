from prepare import *
def readcsv(n):return list(csv.DictReader(open(n+'.csv',encoding='utf-8-sig')))
def reduce_batch(ms):
 tag='b'+ms[0]['id']+'-'
 out=pathlib.Path('over'+ms[0]['id']+'.json.gz')
 if out.exists():return True
 ids={m['conditionId']:m['id'] for m in ms}
 tape={k:{} for k in ids.values()}
 count=collections.Counter()
 for i in range(200):
  path=pathlib.Path(tag+str(i)+'.json.gz')
  if not path.exists():return False
  try:h=load(tag+str(i))
  except (OSError,EOFError):return False
  for x in h['data']:
   mid=ids[x['condition_id']]
   if x['outcome']!='Over':continue
   assert x['slug']==next(m['slug'] for m in ms if m['id']==mid)
   count[mid]+=1
   t=x['timestamp'];p=price(x['price'])
   low,high=tape[mid].get(t,(p,p))
   tape[mid][t]=(min(low,p),max(high,p))
  if not h['pagination']['has_more']:break
 else:raise ValueError(tag)
 out.write_bytes(gzip.compress(json.dumps({mid:[count[mid],sorted((t,*v) for t,v in times.items())] for mid,times in tape.items()}).encode(),1))
 return True
def batches():
 m=json.load(open('markets.json'))
 return [m[j:j+15] for j in range(0,len(m),15)]
if __name__=='__main__':
 bs=batches()
 for _ in range(55):
  done=sum(reduce_batch(v) for v in bs)
  print(done,len(bs),flush=True)
  if done==len(bs):break
  time.sleep(15)
