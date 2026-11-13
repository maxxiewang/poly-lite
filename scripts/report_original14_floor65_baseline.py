"""Two paired descriptive lists for the original 14-city configuration."""
import csv,hashlib,json,math
from pathlib import Path
from audit_weather_price_tail_exit import write_csv
ROOT=Path(__file__).resolve().parents[1];OUT=ROOT/'output/weather/original_14_floor65_baseline'
def read(p):
 with p.open() as f:return list(csv.DictReader(f))
def stats(rows):
 n=len(rows);loss=sum(r['final_winner']=='False' for r in rows);pnl=math.fsum(int(r['final_winner']=='True')/float(r['entry_price'])-1 for r in rows)
 return dict(trades=n,losses=loss,failure_rate=loss/n if n else None,total_proxy_usd=pnl,mean_proxy_usd=pnl/n if n else None)
def main():
 OUT.mkdir(exist_ok=True);parent=json.loads((ROOT/'output/weather/selected_18_cities_entry_1h_floor65/summary.json').read_text());old=read(ROOT/'output/weather/selected_18_cities_entry_1h_floor65/selected_daily.csv');tables={'floor65':[],'no_floor':[]};allrows=[];hashes={};coverage=[]
 for c in parent['cities']:
  cid=c['city_id']
  if cid in [3,5,39,48]:continue
  p=ROOT/c['source_study']/'cities'/str(cid)/'entry_decisions.csv';hashes[str(p.relative_to(ROOT))]=hashlib.sha256(p.read_bytes()).hexdigest()
  rows=[r for r in read(p) if int(r['threshold_cents'])==c['threshold_cents']]
  valid=[r for r in rows if r['base_status']=='trade' and r['history_complete']=='True'];kept=[r for r in valid if float(r['history_min_price_cents'])>=65-1e-9]
  assert {(r['market_date'],r['token']) for r in kept}=={(r['market_date'],r['token']) for r in old if int(r['city_id'])==cid and r['status']=='buy_hold'}
  assert len({r['market_date'] for r in valid})==len(valid)
  base=dict(city_id=cid,city=c['city'],threshold_cents=c['threshold_cents'])
  for key,data in [('floor65',kept),('no_floor',valid)]:tables[key].append(dict(**base,**stats(data)))
  coverage.append(dict(**base,timezone=c['timezone'],start=c['market_date_start'],end=c['market_date_end'],archived_days=len(rows),paired_days=len(valid),excluded_days=len(rows)-len(valid)))
  allrows.extend({**base,**r,'passes_floor65':float(r['history_min_price_cents'])>=65-1e-9} for r in valid)
 totals={}
 for key,table in tables.items():
  table.sort(key=lambda r:(-r['failure_rate'],-r['losses'],r['city_id']));write_csv(OUT/(key+'.csv'),table)
  totals[key]=stats([r for r in allrows if key=='no_floor' or r['passes_floor65']])
  assert totals[key]['trades']==sum(r['trades'] for r in table) and totals[key]['losses']==sum(r['losses'] for r in table)
 write_csv(OUT/'paired_daily.csv',allrows);write_csv(OUT/'coverage.csv',coverage)
 summary=dict(parameters=dict(city_count=14,removed_from_original18=[3,5,39,48],lookback_minutes=60,max_staleness_seconds=300,fidelity_minutes=1,stake_usd=1,entry='original city-specific thresholds; first archived touch only',stop='actual closedTime exclusive',no_floor='no price floor, but same complete-hour cohort as floor65',reentry=False,rolling_wait=False),totals=totals,tables=tables,coverage=coverage)
 (OUT/'summary.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2)+'\n');(OUT/'input_fingerprints.json').write_text(json.dumps(hashes,indent=2)+'\n');assert len(coverage)==14
 (OUT/'validation.json').write_text(json.dumps(dict(passed=True,city_count=14,all_floor65_buys_reconciled=True,one_row_per_city_day=True,aggregate_counts_reconciled=True,raw_windows_reused_from_previously_validated_sources=True),indent=2)+'\n')
 lines=['# 原14城：65¢过滤与不加底线的两张基线表','',
  '恢复研究范围，不恢复生产名单。排除原18城中的东京、釜山、成都、广州，其余14城保持各自原入场门槛。不是全城统一90¢。',
  '每城市日只取该城市入场门槛的首次归档触达，不换档、不等待、不重试，持有结算。两组共用首次触达及前60分钟面板均可判断的日期，不加底线表只是取消最低65¢的条件，并不纳入历史缺口日期。',
  '每表按失败比例降序，同率按失败数及城市ID排序。不是未来概率，不代表当前滚动等待和真实盘口成交。']
 for key,title in [('floor65','加前60分钟一直≥65¢'),('no_floor','不加65¢价格底线')]:
  lines+=['','## '+title,'','|城市|入场门槛¢|笔数|输单|失败率|累计代理USD|每笔代理USD|','|---|---:|---:|---:|---:|---:|---:|']
  for r in tables[key]+[dict(city='合计',threshold_cents='—',**totals[key])]:lines.append(f"|{r['city']}|{r['threshold_cents']}|{r['trades']}|{r['losses']}|{r['failure_rate']:.2%}|{r['total_proxy_usd']:.4f}|{r['mean_proxy_usd']:.4f}|")
 lines+=['','## 覆盖、验证与限制',f"归档{sum(r['archived_days'] for r in coverage)}城市日，成对{len(allrows)}日，其余排除；完整范围与IANA时区见coverage.csv。",
  '规范要求实际closedTime、唯一赢家、新鲜面板和缺口显式排除；当前复用已验证特征，65¢交易与原冻结单一配置完全对账，各城日期唯一、两表合计核对通过。',
  '固定名义1 USD显示价代理收益=y/p−1，非best ask/深度/VWAP或可成交收益，不含费用滑点。原始价格粒度1分钟，最长陈旧300秒，开盘左截断沿用源审计。',
  '尚未补齐近期历史、盘口和实盘回放；未注册前端，本专项不是标准checkpoint城市回测交付。无生产配置变更，未运行无关前端测试。',
  '复现：python3 scripts/report_original14_floor65_baseline.py。']
 (OUT/'REPORT.md').write_text('\n'.join(lines)+'\n');print(json.dumps(dict(tables=tables,totals=totals,archived=sum(r['archived_days'] for r in coverage),paired=len(allrows)),ensure_ascii=False))
if __name__=='__main__':main()
