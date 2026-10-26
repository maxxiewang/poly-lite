import json,csv,gzip,math
from pathlib import Path
from collections import defaultdict
from datetime import datetime
import sys
sys.path.insert(0,'/Users/maxxie/Documents/Projects/Python/poly-lite/poly_data/scripts')
from download_polymarket_temperature_city_history import parse_time
R=Path('/Users/maxxie/Documents/Projects/Python/poly-lite/poly_data')
O=R/'output/weather/first_observed_price_bands_80_100'
s=json.loads((O/'summary.json').read_text())
rows=list(csv.DictReader((O/'daily_first_observed.csv').open()))
groups=defaultdict(list)
for row in rows:
 groups[(int(row['city_id']),int(row['band_index']))].append(row)
 assert .8+.05*int(row['band_index'])-1e-10<=float(row['entry_price'])<.85+.05*int(row['band_index'])-1e-10
 assert row['failed']=='True' or row['final_winner_is_higher']=='False'
 assert math.isclose(float(row['stake_proxy_pnl_usd']),-1 if row['failed']=='True' else 1/float(row['entry_price'])-1,abs_tol=1e-10)
assert len({(r['city_id'],r['market_date'],r['band_index']) for r in rows})==len(rows)
checks=0
for city in s['cities']:
 for i,g in enumerate(city['grid']):
  rr=groups[(g['city_id'],i)]
  assert len(rr)==g['valid_entries']
  assert sum(r['failed']=='True' for r in rr)==g['final_losses']
  assert sum(r['final_winner_is_higher']=='True' for r in rr)==g['upward_settlement_count']
  assert math.isclose(sum(float(r['stake_proxy_pnl_usd']) for r in rr),g['total_stake_proxy_pnl_usd'],abs_tol=1e-8)
 # Independently reconstruct one observed day per city without rank_favourite.
 sample=next(r for r in city['daily'])
 day=sample['market_date'];a=next(a for a in city['audit'] if a['market_date']==day)
 p=json.loads(gzip.decompress((R/a['source']).read_bytes()))
 start=parse_time(p['event'].get('startDate') or p['event'].get('creationDate'))
 close=parse_time(p['event']['closedTime'])
 updates=defaultdict(list)
 for token,history in p['histories'].items():
  for pt in history:
   if start<=pt['t']<close and 0<=pt['p']<=1:updates[int(pt['t'])].append((token,pt['p']))
 tokens={m['yes_token'] for m in p['metadata']};latest={};first={}
 for t,changes in sorted(updates.items()):
  for token,price in changes:latest[token]=(t,price)
  if any(token not in latest or t-latest[token][0]>300 for token in tokens):continue
  top=max(latest[token][1] for token in tokens)
  if not(.8<=top<1):continue
  band=min(3,int((top*100-80+1e-8)//5))
  if band not in first:first[band]=(t,top)
 expected={int(r['band_index']):r for r in city['daily'] if r['market_date']==day}
 assert first.keys()==expected.keys(),(city['city'],day)
 for band,(t,price) in first.items():
  r=expected[band]
  assert int(datetime.fromisoformat(r['entry_local']).timestamp())==t
  assert math.isclose(float(r['entry_price']),price,abs_tol=1e-10)
 checks+=1
print('PASS: 76 cells independently reconciled to CSV; per-band uniqueness/payout/boundaries; naive first-observation replay for',checks,'cities.')
