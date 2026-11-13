"""Case-only observed stop evidence; invalid paths never enter strategy PnL."""
import csv,gzip,hashlib,json
from bisect import bisect_right
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo
from backtest_selected11_fixed_stops import stop_path,fresh
from download_polymarket_temperature_city_history import parse_time
from restore_weather_price_archives import metadata_error
from audit_weather_price_tail_exit import write_csv
ROOT=Path(__file__).resolve().parents[1]
OUT=ROOT/'output/weather/original_14_seven_loser_stops'
def main():
 OUT.mkdir(exist_ok=True)
 baseline=ROOT/'output/weather/original_14_floor65_baseline/paired_daily.csv'
 rows=list(csv.DictReader(baseline.open()))
 buys=[r for r in rows if r['passes_floor65']=='True'];assert len(buys)==598
 losers=[r for r in buys if r['final_winner']=='False'];assert len(losers)==7
 summary=json.loads((ROOT/'output/weather/original_14_floor65_baseline/summary.json').read_text())
 zones={r['city_id']:r['timezone'] for r in summary['coverage']}
 results=[];hashes={str(baseline.relative_to(ROOT)):hashlib.sha256(baseline.read_bytes()).hexdigest()}
 for r in losers:
  cid=int(r['city_id']);zone=ZoneInfo(zones[cid])
  inv=json.loads((ROOT/f'output/weather/first_observed_price_bands_47_cities/cities/{cid}.json').read_text())
  item=next(x for x in inv['audit'] if x['market_date']==r['market_date']);raw=(ROOT/item['source']).read_bytes();digest=hashlib.sha256(raw).hexdigest();assert digest==item['sha256'];hashes[item['source']]=digest
  p=json.loads(gzip.decompress(raw));assert not metadata_error(p['metadata'])
  start=parse_time(p['event'].get('startDate') or p['event'].get('creationDate'));close=parse_time(p['event']['closedTime']);entry=int(float(r['entry_ts']));price=float(r['entry_price'])
  winner=next(m for m in p['metadata'] if m['is_winner']=='true');assert winner['yes_token']!=r['token']
  pts=sorted(set((x['t'],x['p']) for x in p['histories'][r['token']] if start<=x['t']<close));assert (entry,price) in pts
  series={k:sorted({x['t'] for x in v if start<=x['t']<close}) for k,v in p['histories'].items()}
  for stop in (65,55,45,35,30,25):
   path=stop_path(pts,entry,close,stop);t=path['exit_ts'];hit=path['stop_observed'];panel=fresh(series,t) if hit else None
   previous=max((x for x in pts if x[0]<t),default=None)
   # Independently verify earliest recorded crossing and raw observed exit price.
   hits=[x for x in pts if entry<x[0]<close and x[1]<=stop/100]
   assert (min(hits) if hits else None)==((t,path['stop_price']) if hit else None)
   valid=path['monitor_gap_seconds']==0 and (not hit or panel)
   reasons=[]
   if path['monitor_gap_seconds']:reasons.append('held_token_monitor_gap')
   if hit and not panel:reasons.append('other_bucket_panel_stale_or_missing')
   results.append(dict(city=r['city'],city_id=cid,market_date=r['market_date'],timezone=str(zone),entry_local=r['entry_local'],entry_price=price,bucket=r['bucket'],winning_bucket=winner['bucket_title'],stop_cents=stop,**path,exit_local=datetime.fromtimestamp(t,zone).isoformat(),minutes_after_entry=(t-entry)/60,minutes_before_close=(close-t)/60,previous_price=previous[1] if previous else None,seconds_since_previous=t-previous[0] if previous else None,panel_fresh=panel,strict_valid=valid,reason=';'.join(reasons),observed_price_recovery_usd=path['stop_price']/price if hit else None,strict_proxy_pnl_usd=(path['stop_price']/price-1 if hit else -1) if valid else None,source=item['source']))
 write_csv(OUT/'cases.csv',results)
 (OUT/'input_fingerprints.json').write_text(json.dumps(hashes,indent=2)+'\n')
 lines=['# 原14城7笔最终输单：止损路径病例审计','', '基线598笔、7笔最终输单，前60分钟≥65¢，各城原首次触达门槛；只检查这7笔，不评估赢家误止损或完整策略收益。',f"病例市场日范围：{min(r['market_date'] for r in losers)} 至 {max(r['market_date'] for r in losers)}。时区按各城市IANA记录于cases.csv。价格请求粒度1分钟，陈旧阈值300秒；入场后至实际closedTime（不含），首次观测价≤阈值，使用实际记录价，不插值，不假定阈值成交。",'', '|城市|市场日|入场¢|65线记录¢|55线记录¢|45线记录¢|35线记录¢|30线记录¢|25线记录¢|','|---|---|---:|---:|---:|---:|---:|---:|---:|']
 for r in sorted(losers,key=lambda r:next(x['stop_price'] for x in results if x['city_id']==int(r['city_id']) and x['market_date']==r['market_date'] and x['stop_cents']==45),reverse=True):
  a=[x for x in results if x['city_id']==int(r['city_id']) and x['market_date']==r['market_date']]
  lines.append('|'+ '|'.join([r['city'],r['market_date'],f"{float(r['entry_price'])*100:g}"]+[f"{x['stop_price']*100:g}" if x['stop_observed'] else '未观测' for x in a])+'|')
 lines+=['','以上是原始记录证据表，包含严格回测排除的路径，不能将全部价格汇总为有效收益。每笔1 USD时，观察价对应的回收额=观察价/入场价；只有strict_valid为真的路径才填写strict_proxy_pnl_usd。','', '## 45¢逐笔证据']
 for x in results:
  if x['stop_cents']==45:lines.append(f"- {x['city']} {x['market_date']}：首次记录{x['stop_price']*100:g}¢，当地{x['exit_local']}；距入场{x['minutes_after_entry']:.1f}分钟、距实际关盘{x['minutes_before_close']:.1f}分钟；上一条价{x['previous_price']*100:g}¢、相隔{x['seconds_since_previous']}秒；此前超过300秒新鲜度的累计缺口{x['monitor_gap_seconds']}秒；严格有效={x['strict_valid']}，原因={x['reason'] or '无'}。")
 lines+=['','## 规范、当前实现、未完成','规范要求：唯一赢家、实际closedTime、完整新鲜面板，不将缺失视为未触发。当前实现：7份原始归档SHA256、唯一赢家和入场价格核验，42次首触达独立检查；原始记录证据保留，严格不合格路径不计收益。','尚未完成：历史可成交卖盘、分钟间未观察路径、14城赢家误止损配套回放；不能据此评价整体止损策略。历史显示价格不是best bid、深度或VWAP。本专项非标准checkpoint城市研究，未注册前端；未改生产，无前端变更故未运行前端测试。']
 (OUT/'REPORT.md').write_text('\n'.join(lines)+'\n')
 (OUT/'validation.json').write_text(json.dumps(dict(passed=True,baseline_buys=len(buys),losers=len(losers),sha_and_winner_checked=7,first_crossings_checked=len(results)),indent=2)+'\n')
 print('\n'.join(lines))
if __name__=='__main__':main()
