from full_panel import *
def validate():
 ms=json.load(open('all_lines.json'))
 overlaps=0;count=0
 def sig(x):return (x['timestamp'],x['condition_id'],x['price'],x['size'],x['outcome'],x['side'])
 for j in range(0,len(ms),15):
  part=ms[j:j+15]
  p=f'b{part[0]["id"]}-{len(part)}-'
  if not pathlib.Path(p+'0.json.gz').exists():continue
  rows=collections.defaultdict(list)
  for i in range(100):
   h=loadfile(p+str(i))
   for x in h['data']:rows[x['condition_id']].append(sig(x))
   if not h['pagination']['has_more']:break
  assert not h['pagination']['has_more']
  assert set(rows).issubset({m['conditionId'] for m in part})
  for m in part:
   h=loadfile('t'+m['id']+'-0')
   if 'derived_from_batch' not in h:overlaps+=1
   assert sorted(rows[m['conditionId']])==sorted(sig(x) for x in trades(m)),m['slug']
   count+=1
 print('batch coverage',count,'overlapping singles',overlaps)
if __name__=='__main__':validate()
