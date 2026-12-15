import csv,collections,statistics
from pathlib import Path
def read(name):
 with (Path(__file__).parent/(name+'.csv')).open(encoding='utf-8-sig') as f:return list(csv.DictReader(f))
def group(x):return next(s for n,s in [(5,'1-5'),(10,'6-10'),(15,'11-15'),(20,'16-20'),(25,'21-25'),(1000,'26+')] if x<=n)
def run():
 cur=read('../season/trade_lines')
 raw=collections.Counter(x['game'] for x in cur)
 seen=collections.Counter(x['game'] for x in cur if x['status']=='ok')
 rows=[];support={}
 for season,gs,signals in [('2025',[(x['game'],int(x['lines']),int(x['observed_lines'])) for x in read('coverage') if x['phase']=='regular' and x['status'] in ('entry','no_signal')],[x for x in read('B_entries') if x['phase']=='regular']),('2026',[(g,raw[g],v) for g,v in seen.items()],read('../season/baseline_b_v1/signals'))]:
  picks={x['game']:x for x in signals}
  assert len(picks)==len(signals) and picks.keys()<={x[0] for x in gs}
  assert len(picks)==(215 if season=='2025' else 201)
  for i in (1,2):
   data={x[0]:x[i] for x in gs};support[season,i]=set(data.values())
   for cat in ['all','1-5','6-10','11-15','16-20','21-25','26+']:
    games=[g for g,n in data.items() if cat=='all' or group(n)==cat]
    z=[picks[g] for g in games if g in picks]
    if not games:continue
    total=sum(float(x['pnl']) for x in z)
    r=dict(season=season,metric=['','listed','observed'][i],bin=cat,games=len(games),entries=len(z),losses=sum(1-int(float(x['win'])) for x in z),usd=round(total,4),avg=round(total/len(z),4) if z else '')
    rows.append(r);print(*r.values())
   print('range',min(data.values()),max(data.values()),statistics.median(data.values()))
 for i in (1,2):print('shared',support['2025',i]&support['2026',i])
 with (Path(__file__).parent/'B_cross.csv').open('w',newline='',encoding='utf-8-sig') as f:
  w=csv.DictWriter(f,fieldnames=rows[0]);w.writeheader();w.writerows(rows)
if __name__=='__main__':run()
