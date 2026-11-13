"""Paired 65/55/45/35/30/25c stop diagnostics on frozen first-touch floor65 entries."""
import csv,gzip,hashlib,json,math,re
from bisect import bisect_right
from collections import Counter
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo
from audit_weather_price_tail_exit import write_csv
from download_polymarket_temperature_city_history import parse_time
from restore_weather_price_archives import metadata_error
ROOT=Path(__file__).resolve().parents[1];OUT=ROOT/'output/weather/selected_11_stops_65_55_45_35_30_25';STOPS=(65,55,45,35,30,25)
def read(p):
 with p.open() as f:return list(csv.DictReader(f))
def stop_path(points,entry,close,stop):
 hit=next(((t,p) for t,p in points if entry<t<close and p<=stop/100),None)
 until=hit[0] if hit else close;stamps=[entry]+[t for t,p in points if entry<t<until]+[until]
 gap=sum(max(0,b-a-300) for a,b in zip(stamps,stamps[1:]))
 return dict(stop_observed=hit is not None,exit_ts=until,stop_price=hit[1] if hit else None,monitor_gap_seconds=gap)
def fresh(series,t):
 return all((i:=bisect_right(ts,t)-1)>=0 and t-ts[i]<=300 for ts in series.values())
def stats(rows):
 n=len(rows);pnl=math.fsum(r['pnl'] for r in rows);hold=math.fsum(r['hold_pnl'] for r in rows)
 return dict(trades=n,final_losers=sum(r['final_loser'] for r in rows),stops=sum(r['exit_kind']=='stop' for r in rows),
  stopped_final_losers=sum(r['exit_kind']=='stop' and r['final_loser'] for r in rows),
  stopped_final_winners=sum(r['exit_kind']=='stop' and not r['final_loser'] for r in rows),
  negative_pnl_trades=sum(r['pnl']<0 for r in rows),total_proxy_usd=pnl,mean_proxy_usd=pnl/n if n else None,
  saved_loss_usd=math.fsum(r['pnl']-r['hold_pnl'] for r in rows if r['final_loser']),
  sacrificed_winner_usd=-math.fsum(r['pnl']-r['hold_pnl'] for r in rows if not r['final_loser']),delta_vs_hold_usd=pnl-hold)
def main():
 OUT.mkdir(exist_ok=True);code=(ROOT/'next/weather-entry/strategy.ts').read_text();config=dict((int(a),int(b)) for a,b in re.findall(r'\[(\d+), (\d+)\]',code.split('export const cities')[0]));assert len(config)==11
 selected=ROOT/'output/weather/selected_18_cities_entry_1h_floor65/selected_daily.csv';all_daily=[r for r in read(selected) if int(r['city_id']) in config];buys=[r for r in all_daily if r['status']=='buy_hold'];inventories={};hashes={str(selected.relative_to(ROOT)):hashlib.sha256(selected.read_bytes()).hexdigest(),'next/weather-entry/strategy.ts':hashlib.sha256(code.encode()).hexdigest()}
 for cid in config:
  inv=json.loads((ROOT/f'output/weather/first_observed_price_bands_47_cities/cities/{cid}.json').read_text());inventories[cid]={r['market_date']:r for r in inv['audit']}
 candidates=[];audits=[]
 for index,r in enumerate(buys):
  cid=int(r['city_id']);assert int(r['threshold_cents'])==config[cid];item=inventories[cid][r['market_date']];raw=(ROOT/item['source']).read_bytes();digest=hashlib.sha256(raw).hexdigest();assert digest==item['sha256'];hashes[item['source']]=digest
  p=json.loads(gzip.decompress(raw));assert not metadata_error(p['metadata']);start=parse_time(p['event'].get('startDate') or p['event'].get('creationDate'));close=parse_time(p['event']['closedTime']);entry=int(float(r['entry_ts']));price=float(r['entry_price']);assert start<=entry<close
  points=sorted(set((x['t'],x['p']) for x in p['histories'][r['token']] if start<=x['t']<close));assert (entry,price) in points
  timestamps={k:sorted({x['t'] for x in vals if start<=x['t']<close}) for k,vals in p['histories'].items()};assert fresh(timestamps,entry)
  winner=next(m for m in p['metadata'] if m['is_winner']=='true');lost=winner['yes_token']!=r['token'];assert lost==(r['final_winner']=='False');hold=int(not lost)/price-1;assert abs(hold-float(r['stake_proxy_pnl_usd']))<1e-10
  zone=ZoneInfo(next(c['timezone'] for c in json.loads((ROOT/'output/weather/selected_18_cities_entry_1h_floor65/summary.json').read_text())['cities'] if c['city_id']==cid))
  base=dict(city_id=cid,city=r['city'],market_date=r['market_date'],timezone=str(zone),threshold_cents=config[cid],token=r['token'],bucket=r['bucket'],winning_bucket=winner['bucket_title'],source=item['source'],entry_ts=entry,entry_local=r['entry_local'],entry_price=price,closed_ts=close,final_loser=lost,hold_pnl=hold)
  group=[dict(**base,rule='hold',stop_cents=None,valid=True,reason='',stop_observed=False,exit_kind='settlement',exit_ts=close,exit_price=int(not lost),pnl=hold,monitor_gap_seconds=None)]
  for stop in STOPS:
   result=stop_path(points,entry,close,stop);panel_ok=not result['stop_observed'] or fresh(timestamps,result['exit_ts']);reason='held_token_monitor_gap' if result['monitor_gap_seconds']>0 else 'stop_panel_incomplete_or_stale' if not panel_ok else ''
   exitprice=result['stop_price'] if result['stop_observed'] else int(not lost)
   group.append(dict(**base,rule=f'stop{stop}',stop_cents=stop,valid=not reason,reason=reason,**result,exit_kind='stop' if result['stop_observed'] else 'settlement',exit_price=exitprice,
    pnl=exitprice/price-1 if not reason else None))
  common=all(x['valid'] for x in group)
  for x in group:x.update(in_common=common,exit_local=datetime.fromtimestamp(x['exit_ts'],zone).isoformat())
  candidates.extend(group);audits.append(dict(**base,in_common=common,excluded_reasons=';'.join(sorted({x['reason'] for x in group if x['reason']}))))
  if (index+1)%100==0:print('raw entries checked',index+1,flush=True)
 rules=['hold']+[f'stop{x}' for x in STOPS];grid=[dict(rule=rule,**stats([r for r in candidates if r['rule']==rule and r['in_common']])) for rule in rules];grid.sort(key=lambda r:-r['total_proxy_usd'])
 per_rule=[dict(rule=rule,unknown_entries=sum(r['rule']==rule and not r['valid'] for r in candidates),**stats([r for r in candidates if r['rule']==rule and r['valid']])) for rule in rules]
 write_csv(OUT/'per_rule_coverage.csv',per_rule)
 cities=[]
 for cid in config:
  for rule in rules:
   rows=[r for r in candidates if r['city_id']==cid and r['rule']==rule and r['in_common']]
   name=next(r['city'] for r in audits if r['city_id']==cid);cities.append(dict(city_id=cid,city=name,rule=rule,**stats(rows)))
 cities.sort(key=lambda r:(r['rule'],-r['delta_vs_hold_usd'],r['city_id']))
 write_csv(OUT/'rule_ranking.csv',grid);write_csv(OUT/'city_comparison.csv',cities);write_csv(OUT/'candidate_daily.csv',candidates);write_csv(OUT/'entry_audit.csv',audits)
 write_csv(OUT/'stop_cases.csv',[r for r in candidates if r['in_common'] and r['exit_kind']=='stop'])
 write_csv(OUT/'excluded_entries.csv',[r for r in audits if not r['in_common']]);write_csv(OUT/'baseline_city_days.csv',all_daily)
 full_hold=stats([r for r in candidates if r['rule']=='hold']);common=sum(r['in_common'] for r in audits)
 losing_entries=[r for r in candidates if r['rule']=='hold' and r['final_loser']]
 optimistic=[]
 for stop in STOPS:
  verified_winners=[r for r in candidates if r['in_common'] and r['rule']==f'stop{stop}' and r['exit_kind']=='stop' and not r['final_loser']]
  saved=math.fsum(stop/100/r['entry_price'] for r in losing_entries)
  harm=math.fsum((1-stop/100)/r['entry_price'] for r in verified_winners)
  optimistic.append(dict(stop_cents=stop,all_baseline_losers=len(losing_entries),verified_false_stops=len(verified_winners),max_loser_savings_usd=saved,min_verified_winner_harm_usd=harm,optimistic_delta_upper_bound_usd=saved-harm))
 write_csv(OUT/'optimistic_stop_bounds.csv',optimistic)
 write_csv(OUT/'all_baseline_loser_paths.csv',[r for r in candidates if r['final_loser']])
 summary=dict(parameters=dict(city_thresholds=config,history_floor_cents=65,lookback_minutes=60,fidelity_minutes=1,max_staleness_seconds=300,stake_usd=1,
  entry='original first archived touch; no rolling wait',stops=list(STOPS),exit='first observed price <= stop after entry and before actual closedTime; use observed price, never stop threshold',
  monitoring='held token continuously fresh until stop/close; full panel fresh at stop; all seven rules use intersection of eligible entries',reentry=False),
  archived_city_days=len(all_daily),baseline_status_counts=dict(Counter(r['status'] for r in all_daily)),baseline_entries=len(buys),baseline_all_hold=full_hold,common_entries=common,excluded_entries=len(buys)-common,
  excluded_final_losers=sum(r['final_loser'] for r in audits if not r['in_common']),exclusion_reasons=dict(Counter(r['excluded_reasons'] for r in audits if not r['in_common'])),grid=grid,cities=cities,per_rule_coverage=per_rule,optimistic_bounds=optimistic)
 (OUT/'summary.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2)+'\n');(OUT/'input_fingerprints.json').write_text(json.dumps(hashes,indent=2)+'\n')
 lines=['# 当前11城：不止损与65/55/45/35/30/25¢止损','',
  '保持各城原入场门槛、前60分钟≥65¢、首次触达入场，每城日最多一笔，止损后不重入。这里不是当前滚动等待生产的完整复现。',
  '买入后显示价首次≤止损线时，以当时实际观测价格计算退出，不能假定卖在止损线。例如65¢触发时已跳到0.5¢，按0.5¢计。未触发持有结算。固定名义1 USD，退出代理收益=退出价/入场价−1。',
  '监控截止为实际closedTime独占；持有档监控至退出/结算有超过300秒缺口，或止损时全档面板不新鲜，整条规则无法判断。七种方案只在全部可判断的相同买入集合上比较。',
  f"原{len(all_daily)}归档城市日中有{len(buys)}笔基线买入，持有到结算输单{full_hold['final_losers']}笔；止损可比交集{common}笔，排除{len(buys)-common}笔，其中包含最终输单{summary['excluded_final_losers']}笔。剔除原因：{summary['exclusion_reasons']}。",'',
  '## 按累计代理收益降序',
  '|规则|可比买入|触发止损|止损最终输单|误止损最终赢家|实际代理亏损笔数|累计代理USD|每笔代理USD|相对持有变化USD|',
  '|---|---:|---:|---:|---:|---:|---:|---:|---:|']
 for g in grid:lines.append(f"|{g['rule']}|{g['trades']}|{g['stops']}|{g['stopped_final_losers']}|{g['stopped_final_winners']}|{g['negative_pnl_trades']}|{g['total_proxy_usd']:.4f}|{g['mean_proxy_usd'] if g['mean_proxy_usd'] is not None else '—'}|{g['delta_vs_hold_usd']:+.4f}|")
 lines+=['','## 各规则独立可判断样本（分母不同，不用于直接收益排名）','误止损：原本持有到结算会赢，却在入场后触发止损退出。无法判断的路径不当作未止损。','|规则|可判断笔数|无法判断笔数|误止损赢家|止损最终输单|','|---|---:|---:|---:|---:|']
 for g in per_rule:lines.append(f"|{g['rule']}|{g['trades']}|{g['unknown_entries']}|{g['stopped_final_winners']}|{g['stopped_final_losers']}|")
 lines+=['','## 止损的得与失','|规则|减少最终输单损失USD|牺牲赢家收益USD|净变化USD|','|---|---:|---:|---:|']
 for g in grid:
  if g['rule']!='hold':lines.append(f"|{g['rule']}|{g['saved_loss_usd']:.4f}|{g['sacrificed_winner_usd']:.4f}|{g['delta_vs_hold_usd']:+.4f}|")
 lines+=['','## 给止损最有利的上限情景',
  '主比较交集不含原3笔输单，不能仅凭主表选择生产止损线。额外假设：全部3笔最终输单都能恰好在止损线退出；已确认误止损赢家也都按止损线退出（比实际观测价更有利）；其余被排除的赢家全部不受损。只使用入场价格与结算，不把这当成真实成交。',
  '在固定历史入场和硬止损、不重入的显示价模型下，这是偏向止损的收益变化上限；没有证明未来表现，更不覆盖分钟采样间未观测路径。',
  '|止损线|全3笔输单最多挽回USD|已确认赢家至少牺牲USD|净变化上限USD|',
  '|---|---:|---:|---:|']
 for g in sorted(optimistic,key=lambda r:-r['optimistic_delta_upper_bound_usd']):lines.append(f"|{g['stop_cents']}¢|{g['max_loser_savings_usd']:.4f}|{g['min_verified_winner_harm_usd']:.4f}|{g['optimistic_delta_upper_bound_usd']:+.4f}|")
 lines+=['', '原3笔输单的所有观测退出价和缺口原因见all_baseline_loser_paths.csv。多伦多65/55¢路径有效，45¢路径有34秒超出陈旧上限的区间；亚特兰大、巴拿马城持有档连续，但止损时其他档位面板不完整/陈旧，因此严格口径排除。',
  '', '## 规范、验证与限制',
  f"市场日覆盖：{min(r['market_date'] for r in all_daily)} 至 {max(r['market_date'] for r in all_daily)}；各城日期与时区见baseline_city_days.csv和entry_audit.csv。原始价格请求粒度1分钟，陈旧上限300秒，不插值补路径。",
  '规范要求唯一赢家、实际closedTime、缺口显式剔除；当前逐份校验基线买入原始SHA256与结算，止损按实际观察价格计算。城市时区、日期、每笔退出和原始路径见entry_audit.csv及candidate_daily.csv。',
  '共同样本因退出路径完整性筛选，可能存在样本偏差，不可把剔除病例看成没有损失。即使分钟级记录新鲜，也无法排除采样之间触及止损后恢复。',
  '历史显示价不是历史best bid、深度或VWAP，止损未必能按代理价格成交；没有计算卖出费用、滑点和额外订单失败。',
  '尚未完成真实盘口止损成交、当前生产滚动等待基线及近期数据、前端注册。本专项不是标准checkpoint城市回测交付。未改生产、未下单，无前端变更故不跑前端测试。',
  '复现：python3 scripts/backtest_selected11_fixed_stops.py。独立验证见validation.json。']
 (OUT/'REPORT.md').write_text('\n'.join(lines)+'\n');print(json.dumps({k:summary[k] for k in ['baseline_entries','common_entries','excluded_entries','excluded_final_losers','grid']},ensure_ascii=False))
if __name__=='__main__':main()
