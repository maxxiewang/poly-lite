from pathlib import Path
from prepare import *
from baseline_b_v1.check import baseline

def first(rows):
 good=[]
 for x in rows:
  if not .85<=float(x['low'])<=float(x['p'])<.86:continue
  if not 2<=int(x['quarter'])<=4 or float(x['left'])<360:continue
  if not 0<float(x['age'])<=30 or float(x['need'])*60>float(x['left'])*4.5:continue
  good.append(x)
 return min(good,key=lambda x:(int(float(x['t'])),float(x['line'])),default=None)

def regression():
 rows=collections.defaultdict(list)
 for x in csv.DictReader(open('../season/trade_candidates.csv',encoding='utf-8-sig')):
  rows[x['game']].append(x)
 picks=[x for v in rows.values() if (x:=first(v))]
 assert len(picks)==201
 def key(x):return (x['game'],x['id'],x['utc'],float(x['p']),float(x['win']))
 assert set(map(key,picks))==set(map(key,baseline()))
 print('Original B: all 201 signals matched')
def validate():
 from extract import readcsv,batches
 entries=readcsv('B_entries')
 d={x['game']:x for x in entries}
 assert len(d)==len(entries)
 clock=load('clock')
 assert len(readcsv('coverage'))==1322
 assert len(readcsv('line_audit'))==8671
 assert all(pathlib.Path('over'+b[0]['id']+'.json.gz').exists() for b in batches())
 for x in entries:
  assert first([x])==x
  t=int(x['t']);info=clock[x['game']]
  u,q,left,score,_=next(z for z in reversed(info) if z[0]<t)
  assert (t-u,q,left,score)==(int(x['age']),int(x['quarter']),float(x['left']),int(x['score']))
  assert all(z[3]<float(x['line']) for z in info if z[0]<=t)
  assert int(x['win'])==(int(x['final'])>float(x['line']))
  assert abs(int(x['win'])/float(x['p'])-1-float(x['pnl']))<1e-10
 for r in readcsv('B_results'):
  z=[x for x in entries if r['phase'] in ('all',x['phase'])]
  assert len(z)==int(r['entries']) and int(r['wins'])==sum(int(x['win']) for x in z)
  assert abs(sum(float(x['pnl']) for x in z)-float(r['proxy_usd']))<1e-6
  assert int(r['games'])==int(r['excluded'])+int(r['no_signal'])+len(z)
 print('Previous season verified',len(entries))
if __name__=='__main__':
 regression()
 if '--regression' not in sys.argv:validate()
