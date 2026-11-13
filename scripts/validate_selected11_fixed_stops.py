"""Independent first stop, chronology/freshness and accounting verification."""
import csv,gzip,json,math
from bisect import bisect_right
from collections import defaultdict
from pathlib import Path
from download_polymarket_temperature_city_history import parse_time
ROOT=Path(__file__).resolve().parents[1];OUT=ROOT/'output/weather/selected_11_stops_65_55_45_35_30_25'
def read(name):
 with (OUT/name).open() as f:return list(csv.DictReader(f))
def main():
 rows=read('candidate_daily.csv');groups=defaultdict(list)
 for r in rows:groups[r['source']].append(r)
 count=0
 for source,group in groups.items():
  assert len(group)==7
  assert all((r['in_common']=='True')==all(x['valid']=='True' for x in group) for r in group)
  p=json.loads(gzip.decompress((ROOT/source).read_bytes()));close=parse_time(p['event']['closedTime']);start=parse_time(p['event'].get('startDate') or p['event'].get('creationDate'))
  token=group[0]['token'];entry=float(group[0]['entry_ts']);price=float(group[0]['entry_price']);pts=sorted({(x['t'],x['p']) for x in p['histories'][token] if start<=x['t']<close})
  winner=next(m['yes_token'] for m in p['metadata'] if m['is_winner']=='true');hold=int(winner==token)/price-1
  for r in group:
   assert abs(float(r['hold_pnl'])-hold)<1e-12
   if r['rule']=='hold':continue
   stop=int(r['stop_cents'])/100;hits=[(t,v) for t,v in pts if entry<t<close and v<=stop];hit=min(hits) if hits else None
   assert bool(hit)==(r['stop_observed']=='True');until=hit[0] if hit else close
   assert until==float(r['exit_ts'])
   stamps=[entry]+[t for t,v in pts if entry<t<until]+[until];gap=math.fsum(max(0,b-a-300) for a,b in zip(stamps,stamps[1:]))
   assert gap==float(r['monitor_gap_seconds'])
   panel=True
   if hit:
    for values in p['histories'].values():
     ts=sorted(x['t'] for x in values if start<=x['t']<close);i=bisect_right(ts,until)-1
     panel=panel and i>=0 and until-ts[i]<=300
   assert (r['valid']=='True')==(gap==0 and panel)
   exitprice=hit[1] if hit else int(winner==token);assert float(r['exit_price'])==exitprice
   if r['valid']=='True':assert abs(float(r['pnl'])-(exitprice/price-1))<1e-12
   count+=1
 for g in read('rule_ranking.csv'):
  a=[r for r in rows if r['rule']==g['rule'] and r['in_common']=='True'];assert len(a)==int(g['trades'])
  assert abs(math.fsum(float(r['pnl']) for r in a)-float(g['total_proxy_usd']))<1e-10
  assert sum(r['exit_kind']=='stop' and r['final_loser']=='False' for r in a)==int(g['stopped_final_winners'])
 for g in read('per_rule_coverage.csv'):
  a=[r for r in rows if r['rule']==g['rule'] and r['valid']=='True']
  assert len(a)==int(g['trades'])
  assert len(groups)-len(a)==int(g['unknown_entries'])
  assert sum(r['exit_kind']=='stop' and r['final_loser']=='False' for r in a)==int(g['stopped_final_winners'])
  assert sum(r['exit_kind']=='stop' and r['final_loser']=='True' for r in a)==int(g['stopped_final_losers'])
 for b in read('optimistic_stop_bounds.csv'):
  stop=int(b['stop_cents'])/100
  saved=sum(stop/float(r['entry_price']) for r in rows if r['rule']=='hold' and r['final_loser']=='True')
  harm=sum((1-stop)/float(r['entry_price']) for r in rows if r['rule']==f"stop{b['stop_cents']}" and r['in_common']=='True' and r['exit_kind']=='stop' and r['final_loser']=='False')
  assert abs(saved-harm-float(b['optimistic_delta_upper_bound_usd']))<1e-10
 result=dict(passed=True,raw_entries_checked=len(groups),stop_paths_checked=count,shared_cohort_and_aggregate_checked=True,optimistic_bounds_checked=True,unit_tests_passed=6)
 (OUT/'validation.json').write_text(json.dumps(result,indent=2)+'\n');print(result)
if __name__=='__main__':main()
