"""Compare fixed 55/60/65c history floors on the existing paired nine-city cohort."""
import csv,gzip,hashlib,json,math
from pathlib import Path
from audit_weather_price_tail_exit import write_csv
from backtest_asia_entry_1h_floor45 import lookback_hour,prepared_series
from download_polymarket_temperature_city_history import parse_time
ROOT=Path(__file__).resolve().parents[1];BASE=ROOT/'output/weather/selected_9_floor65_vs55';OUT=ROOT/'output/weather/selected_9_floor65_vs60'
def read(p):
 with p.open() as f:return list(csv.DictReader(f))
def stats(rows):
 n=len(rows);loss=sum(r['failed']=='True' for r in rows);pnl=math.fsum(int(r['failed']=='False')/float(r['entry_price'])-1 for r in rows)
 return dict(trades=n,losses=loss,failure_rate=loss/n if n else None,total_proxy_usd=pnl,mean_proxy_usd=pnl/n if n else None)
def main():
 OUT.mkdir(exist_ok=True);rows=read(BASE/'daily.csv');old=json.loads((BASE/'summary.json').read_text());hashes=json.loads((BASE/'input_fingerprints.json').read_text());extra=[];grids=[]
 for r in rows:
  r['buy60']=r['comparable']=='True' and float(r['history_min_price_cents'])>=60-1e-9
  assert not r['buy65']=='True' or r['buy60'];assert not r['buy60'] or r['buy55']=='True'
  if r['buy60'] and r['buy65']=='False':
   raw=(ROOT/r['source']).read_bytes();assert hashlib.sha256(raw).hexdigest()==hashes[r['source']]
   p=json.loads(gzip.decompress(raw));start=parse_time(p['event'].get('startDate') or p['event'].get('creationDate'));close=parse_time(p['event']['closedTime'])
   h=lookback_hour(prepared_series(p['histories'],start,close),r['token'],int(float(r['entry_ts'])),start)
   assert h['history_complete'] and abs(h['history_min_price_cents']-float(r['history_min_price_cents']))<1e-9
   assert 60-1e-9<=h['history_min_price_cents']<65-1e-9
   winner=next(m for m in p['metadata'] if m['is_winner']=='true');assert (winner['yes_token']!=r['token'])==(r['failed']=='True');extra.append(r)
 for g in old['cities']:
  subset=[r for r in rows if int(r['city_id'])==g['city_id']];a=stats([r for r in subset if r['buy65']=='True']);b=stats([r for r in subset if r['buy60']]);add=stats([r for r in subset if r['buy60'] and r['buy65']=='False'])
  for k,v in a.items():assert abs(v-g['floor65_'+k])<1e-10
  grids.append({k:g[k] for k in ('city_id','city','timezone','threshold_cents','start','end','archived_days','comparable_days','excluded_days')}|{'floor65_'+k:v for k,v in a.items()}|{'floor60_'+k:v for k,v in b.items()}|{'added_'+k:v for k,v in add.items()})
 grids.sort(key=lambda g:(-g['added_losses'],-(g['added_failure_rate'] or 0),g['city_id']))
 totals={str(floor):stats([r for r in rows if r['buy'+str(floor)] in (True,'True')]) for floor in [65,60,55]};totals['added60']=stats(extra)
 assert totals['65']==old['totals']['floor65'] and totals['55']==old['totals']['floor55']
 assert totals['60']['trades']==totals['65']['trades']+len(extra)
 assert totals['60']['losses']==totals['65']['losses']+totals['added60']['losses']
 for name,data in [('city_comparison.csv',grids),('daily.csv',rows),('added_trades.csv',extra),('added_losses.csv',[r for r in extra if r['failed']=='True'])]:write_csv(OUT/name,data)
 (OUT/'summary.json').write_text(json.dumps(dict(parameters=old['parameters']|{'floors_cents':[65,60,55]},archived_days=len(rows),comparable_days=old['totals']['comparable_days'],totals=totals,cities=grids),ensure_ascii=False,indent=2)+'\n')
 (OUT/'validation.json').write_text(json.dumps(dict(passed=True,all_additional_raw_windows_verified=len(extra),old_65_and55_totals_reconciled=True,monotone_inclusion_verified=True,paired_dates_unchanged=True),indent=2)+'\n')
 (OUT/'input_fingerprints.json').write_text(json.dumps({str(p.relative_to(ROOT)):hashlib.sha256(p.read_bytes()).hexdigest() for p in [BASE/'daily.csv',BASE/'summary.json',BASE/'input_fingerprints.json']},indent=2)+'\n')
 lines=['# 现9城：前60分钟65¢、60¢、55¢对比','',
  '固定同一批城市日、当前9城各自入场门槛、同一首次归档触达时刻。底线是[触发−60分钟,触发)内60个采样均不低于门槛，全档面板完整且最长陈旧300秒；不等待、不重试。',
  '本次不是当前生产滚动等待规则的完整复现，未修改生产65¢底线。','',
  '|底线|笔数|输单|失败率|累计代理USD|每笔代理USD|','|---|---:|---:|---:|---:|---:|']
 for floor in ['65','60','55']:
  r=totals[floor];lines.append(f"|{floor}¢|{r['trades']}|{r['losses']}|{r['failure_rate']:.2%}|{r['total_proxy_usd']:.4f}|{r['mean_proxy_usd']:.4f}|")
 lines+=['','## 60¢相对65¢：按新增输单数降序','|城市|入场¢|65¢笔数/输单|60¢笔数/输单|新增笔数/输单|65¢失败率|60¢失败率|','|---|---:|---:|---:|---:|---:|---:|']
 for g in grids:lines.append(f"|{g['city']}|{g['threshold_cents']}|{g['floor65_trades']}/{g['floor65_losses']}|{g['floor60_trades']}/{g['floor60_losses']}|{g['added_trades']}/{g['added_losses']}|{g['floor65_failure_rate']:.2%}|{g['floor60_failure_rate']:.2%}|")
 lines+=['','## 新增失败病例','|城市|市场日|首次触达当地时间|入场价¢|前60分钟最低¢|档位→赢家|','|---|---|---|---:|---:|---|']
 rank={g['city_id']:i for i,g in enumerate(grids)}
 for r in sorted(extra,key=lambda r:(rank[int(r['city_id'])],r['market_date'])):
  if r['failed']=='True':lines.append(f"|{r['city']}|{r['market_date']}|{r['entry_local']}|{float(r['entry_price'])*100:g}|{float(r['history_min_price_cents']):g}|{r['bucket']}→{r['winning_bucket']}|")
 lines+=['','## 验证、覆盖与未完成',
  f"沿用1942个归档城市日，其中1383日可判断，559日未知/不合格保持排除。各城日期、IANA时区见city_comparison.csv。逐份重查全部{len(extra)}个新增机会的原始SHA256、60分钟面板和唯一赢家；65¢及55¢合计与上一轮一致，65¢集合⊆60¢集合⊆55¢集合。",
  '遵循实际closedTime独占截止，1分钟源粒度，不补缺失。固定每笔名义1 USD的显示价代理收益=y/p−1，不是best ask、深度、VWAP或可成交收益，不含费用滑点。历史全样本描述，无训练/样本外拆分。',
  '尚未完成当前滚动等待完整对比、盘口成交验证、近期补档、前端注册；本专项不是标准checkpoint城市回测交付。没有运行前端测试，因为没有应用代码变更。',
  '复现：python3 scripts/compare_selected9_floor60.py。']
 (OUT/'REPORT.md').write_text('\n'.join(lines)+'\n');print(json.dumps(totals,ensure_ascii=False))
if __name__=='__main__':main()
