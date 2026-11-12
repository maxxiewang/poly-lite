"""Independent settlement/window/price checks for every additional buy."""
import csv,gzip,json,math
from bisect import bisect_right
from collections import Counter
from pathlib import Path
from download_polymarket_temperature_city_history import parse_time
ROOT=Path(__file__).resolve().parents[1];OUT=ROOT/'output/weather/selected_18_first_vs_rolling_wait'
def read(p):
 with p.open() as f:return list(csv.DictReader(f))
def main():
 rows=read(OUT/'paired_daily.csv');grid=read(OUT/'city_comparison.csv');added=read(OUT/'added_trades.csv');losses=read(OUT/'added_losses.csv')
 assert len(rows)==3709 and len({(r['city_id'],r['market_date']) for r in rows})==3709
 assert added==[r for r in rows if r.get('difference')=='added_buy']
 assert losses==[r for r in added if r['new_failed']=='True']
 for g in grid:
  paired=[r for r in rows if r['city_id']==g['city_id'] and r['paired']=='True'];assert len(paired)==int(g['paired_days'])
  for prefix in ['old','new']:
   buys=[r for r in paired if r[prefix+'_status']=='buy'];pnl=math.fsum(float(r[prefix+'_pnl']) for r in buys)
   assert len(buys)==int(g[prefix+'_trades'])
   assert sum(r[prefix+'_failed']=='True' for r in buys)==int(g[prefix+'_losses'])
   assert abs(pnl-float(g[prefix+'_total_proxy_usd']))<1e-10
  for r in paired:
   if r['old_status']=='buy':
    assert r['new_status']=='buy' and r['old_token']==r['new_token'] and r['old_entry_local']==r['new_entry_local']
    assert abs(float(r['old_pnl'])-float(r['new_pnl']))<1e-12
 checked=0
 for r in added:
  p=json.loads(gzip.decompress((ROOT/r['source']).read_bytes()));t=float(r['new_entry_ts']);close=parse_time(p['event']['closedTime']);assert t<close
  winner=next(m['yes_token'] for m in p['metadata'] if m['is_winner']=='true');assert (r['new_token']!=winner)==(r['new_failed']=='True')
  for token,values in p['histories'].items():
   points=sorted(values,key=lambda x:x['t']);ts=[x['t'] for x in points]
   for at in [t]+list(range(int(t)-3600,int(t),60)):
    i=bisect_right(ts,at)-1;assert i>=0 and at-ts[i]<=300
    if token==r['new_token']:
     assert points[i]['p']>=.65-1e-9
     if at==t:assert points[i]['p']==float(r['new_entry_price']) and int(r['threshold_cents'])/100<=points[i]['p']<1
  assert abs((int(r['new_token']==winner)/float(r['new_entry_price'])-1)-float(r['new_pnl']))<1e-12
  checked+=1
 result=dict(passed=True,city_days=len(rows),city_summaries=len(grid),additional_buys_raw_verified=checked,additional_losses=len(losses),
  checks='same paired denominators, old buys invariant, additional entry price/fresh full history/exclusive close/settlement/PnL; eight synthetic state-machine tests run separately')
 (OUT/'validation.json').write_text(json.dumps(result,indent=2)+'\n');print(result)
if __name__=='__main__':main()
