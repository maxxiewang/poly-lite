"""Check the paired sample, monotone inclusion, settlement PnL and exports."""
import csv,json,math
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1];OUT=ROOT/'output/weather/selected_9_floor65_vs55'
def read(name):
 with (OUT/name).open() as f:return list(csv.DictReader(f))
def main():
 rows=read('daily.csv');extra=read('added_trades.csv');losses=read('added_losses.csv');grid=read('city_comparison.csv')
 assert len(rows)==len({(r['city_id'],r['market_date']) for r in rows})
 assert extra==[r for r in rows if r['buy55']=='True' and r['buy65']=='False']
 assert losses==[r for r in extra if r['failed']=='True']
 for r in rows:
  if r['buy65']=='True':assert r['buy55']=='True'
  if r['comparable']=='False':assert r['buy65']==r['buy55']=='False'
  if r['buy55']=='True' and r['buy65']=='False':assert 55-1e-9<=float(r['history_min_price_cents'])<65-1e-9
  assert (r['failed']=='True')==(r['final_winner']=='False')
 for g in grid:
  city=[r for r in rows if r['city_id']==g['city_id']]
  assert len(city)==int(g['archived_days'])
  for floor in (65,55):
   kept=[r for r in city if r['buy'+str(floor)]=='True'];prefix='floor'+str(floor)+'_'
   failed=sum(r['failed']=='True' for r in kept)
   assert len(kept)==int(g[prefix+'trades']) and failed==int(g[prefix+'losses'])
   assert abs(failed/len(kept)-float(g[prefix+'failure_rate']))<1e-12
   pnl=math.fsum(int(r['failed']=='False')/float(r['entry_price'])-1 for r in kept)
   assert abs(pnl-float(g[prefix+'total_proxy_usd']))<1e-10
 assert [int(g['added_losses']) for g in grid]==sorted([int(g['added_losses']) for g in grid],reverse=True)
 v=json.loads((OUT/'validation.json').read_text());v.update(paired_daily_partition_checked=True,city_stats_independently_recomputed=True,monotone_inclusion_checked=True)
 (OUT/'validation.json').write_text(json.dumps(v,indent=2)+'\n');print(json.dumps(v))
if __name__=='__main__':main()
