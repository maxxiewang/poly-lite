"""Explain first-90c failures using the fixed prior-hour 65c filter."""
import csv,gzip,hashlib,json,statistics
from bisect import bisect_right
from collections import Counter,defaultdict
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo
from audit_weather_price_tail_exit import write_csv
from download_polymarket_temperature_city_history import parse_time
ROOT=Path(__file__).resolve().parents[1];BASE=ROOT/'output/weather/selected_18_first90_daily_audit';FEATURES=ROOT/'output/weather/selected_18_high_price_reversal_audit';OUT=ROOT/'output/weather/selected_18_first90_floor65_audit'

def read(p):
 with p.open() as f:return list(csv.DictReader(f))

def classify(complete,minimum):
 return 'unknown' if not complete else 'pass' if minimum>=65-1e-9 else 'filtered'

def sample_hour(histories,token,entry,start,zone):
 series={k:([x['t'] for x in v],[x['p'] for x in v]) for k,raw in histories.items() for v in [sorted(raw,key=lambda x:x['t'])]}
 samples=[]
 for t in range(entry-3600,entry,60):
  valid={};prices={}
  for k,(ts,ps) in series.items():
   i=bisect_right(ts,t)-1;valid[k]=t>=start and i>=0 and t-ts[i]<=300
   if i>=0:prices[k]=ps[i]
  samples.append(dict(sample_ts=t,sample_local=datetime.fromtimestamp(t,zone).isoformat(),
   full_panel_fresh=all(valid.values()),target_fresh=valid[token],target_price=prices.get(token)))
 return samples

def main():
 OUT.mkdir(exist_ok=True)
 feature={(r['city_id'],r['market_date'],r['token']):r for r in read(FEATURES/'threshold_touches.csv') if r['threshold_cents']=='90'}
 fingerprints=json.loads((FEATURES/'input_fingerprints.json').read_text());daily=[];losses=[];samples=[];raw_checked=0
 for d in read(BASE/'daily.csv'):
  if d['status']!='eligible':continue
  f=feature[d['city_id'],d['market_date'],d['token']]
  assert d['first_observed_ts']==f['first_observed_ts'] and d['price']==f['price']
  r={**d,'history_complete':f['history_complete']=='True','history_observed_minutes':int(f['history_observed_minutes']),
   'history_min_price_cents':float(f['history_min_price_cents']) if f['history_min_price_cents'] else None}
  r['floor65_status']=classify(r['history_complete'],r['history_min_price_cents']);r['failed']=d['failed']=='True';daily.append(r)
  if not r['failed']:continue
  raw=(ROOT/d['source']).read_bytes();assert hashlib.sha256(raw).hexdigest()==fingerprints[d['source']]
  p=json.loads(gzip.decompress(raw));entry=int(float(d['first_observed_ts']));start=parse_time(p['event'].get('startDate') or p['event'].get('creationDate'))
  points=sample_hour(p['histories'],d['token'],entry,start,ZoneInfo(d['timezone']));raw_checked+=1
  full=[x['target_price'] for x in points if x['full_panel_fresh']];target=[x['target_price'] for x in points if x['target_fresh']]
  assert len(full)==r['history_observed_minutes'] and (len(full)==60)==r['history_complete']
  if len(full)==60:assert abs(min(full)*100-r['history_min_price_cents'])<1e-9
  r.update(target_history_minutes=len(target),target_history_min_cents=min(target)*100 if len(target)==60 else None,
   target_only_floor65_status=classify(len(target)==60,min(target)*100 if target else None),
   full_panel_below65_minutes=sum(x['full_panel_fresh'] and x['target_price']<.65-1e-9 for x in points),
   target_below65_minutes=sum(x['target_fresh'] and x['target_price']<.65-1e-9 for x in points),
   first_drop_delay_minutes=(float(d['first_drop_ts'])-entry)/60 if d.get('first_drop_ts') else None,
   local_hour=datetime.fromisoformat(d['first_observed_local']).hour)
  for minutes in [60,30,10]:
   recent=points[-minutes:];valid=[x['target_price'] for x in recent if x['target_fresh']]
   r[f'target_min_last{minutes}_cents']=min(valid)*100 if len(valid)==minutes else None
  samples.extend(dict(city_id=d['city_id'],city=d['city'],market_date=d['market_date'],token=d['token'],**x) for x in points);losses.append(r)
 groups=[]
 for cid in sorted({r['city_id'] for r in daily},key=int):
  allr=[r for r in daily if r['city_id']==cid];bad=[r for r in allr if r['failed']];kept=[r for r in allr if r['floor65_status']=='pass'];complete=[r for r in allr if r['history_complete']]
  groups.append(dict(city_id=cid,city=allr[0]['city'],baseline_days=len(allr),baseline_losses=len(bad),baseline_failure_rate=len(bad)/len(allr),
   complete_history_days=len(complete),complete_history_losses=sum(r['failed'] for r in complete),
   retained_days=len(kept),retained_losses=sum(r['failed'] for r in kept),retained_failure_rate=sum(r['failed'] for r in kept)/len(kept) if kept else None,
   filtered_losses=sum(r['floor65_status']=='filtered' for r in bad),unknown_losses=sum(r['floor65_status']=='unknown' for r in bad),
   removed_winners=sum(not r['failed'] and r['floor65_status']=='filtered' for r in allr),
   unknown_days=sum(r['floor65_status']=='unknown' for r in allr)))
 groups.sort(key=lambda g:(-(g['retained_failure_rate'] if g['retained_failure_rate'] is not None else -1),-g['retained_losses'],int(g['city_id'])))
 rank={g['city_id']:i for i,g in enumerate(groups)};losses.sort(key=lambda r:(rank[r['city_id']],r['market_date']))
 characteristics=[]
 for g in groups:
  cases=[r for r in losses if r['city_id']==g['city_id']]
  delays=[r['first_drop_delay_minutes'] for r in cases if r['first_drop_delay_minutes'] is not None]
  characteristics.append(dict(city=g['city'],failures=len(cases),higher=sum(r['direction']=='higher' for r in cases),
   before_target_day=sum(int(r['target_day_offset'])<0 for r in cases),
   target_day_local_13_17=sum(int(r['target_day_offset'])==0 and 13<=r['local_hour']<=17 for r in cases),
   drop_delay_known=len(delays),median_drop_delay_minutes=statistics.median(delays) if delays else None,
   drop_within30_minutes=sum(v<=30 for v in delays)))
 write_csv(OUT/'failure_characteristics.csv',characteristics)
 for name,rows in [('city_comparison.csv',groups),('failure_cases.csv',losses),('surviving_failures.csv',[r for r in losses if r['floor65_status']=='pass']),('failure_minute_samples.csv',samples),('eligible_daily.csv',daily)]:write_csv(OUT/name,rows)
 totals=dict(baseline_days=len(daily),baseline_losses=len(losses),loss_filter_status=dict(Counter(r['floor65_status'] for r in losses)),
   all_filter_status=dict(Counter(r['floor65_status'] for r in daily)),target_only_loss_filter_status=dict(Counter(r['target_only_floor65_status'] for r in losses)),
   retained_winners=sum(not r['failed'] and r['floor65_status']=='pass' for r in daily),removed_winners=sum(not r['failed'] and r['floor65_status']=='filtered' for r in daily))
 summary=dict(parameters=dict(entry='first archived >=90c and <100c per city-day',window='[entry-3600,entry) sampled every 60 seconds',floor_cents=65,max_staleness_seconds=300,
   primary='full-panel freshness for consistency with historical study',secondary='target-token-only check for failed cases; NOT a win-rate denominator',
   retry=False,wait=False,selection='fixed rule; no parameter search'),totals=totals,cities=groups)
 (OUT/'summary.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2)+'\n')
 hashes={str(p.relative_to(ROOT)):hashlib.sha256(p.read_bytes()).hexdigest() for p in [BASE/'daily.csv',FEATURES/'threshold_touches.csv',FEATURES/'input_fingerprints.json']}
 (OUT/'input_fingerprints.json').write_text(json.dumps(hashes,indent=2)+'\n')
 assert len(losses)==145 and len(daily)==2662 and len(samples)==145*60
 assert sum(g['retained_losses']+g['filtered_losses']+g['unknown_losses'] for g in groups)==145
 (OUT/'validation.json').write_text(json.dumps(dict(passed=True,raw_failure_files_checked=raw_checked,minute_samples_checked=len(samples),
  all_failed_history_features_reconciled=True,eligible_denominator_joined=2662,selection='first90 daily fixed cohort'),indent=2)+'\n')
 lines=['# 首个90多¢失败案例：前60分钟65¢底线复核','',
  '本轮所有城市统一以90¢首次触达为起点，不能与成都94¢、伊斯坦布尔92¢等原冻结配置混为一谈。',
  '固定上一轮每城日首个90多¢档位，不换档、不等待、不重试。先看同一触发时刻的前60分钟是否一直≥65¢。主口径每分钟取过去最近价格、最长陈旧300秒，要求全档面板新鲜；与旧历史研究一致。',
  '失败病例额外检查仅目标档历史，与生产历史底线更接近；这项只有失败病例，不能据此计算生产胜率。缺口归为未知，不能算作被过滤的失败。',
  f"原主样本{len(daily)}日、失败{len(losses)}日。失败分类：{totals['loss_filter_status']}；全部日期分类：{totals['all_filter_status']}。仅目标档检查的失败分类：{totals['target_only_loss_filter_status']}。",'',
  '## 城市比较',
  '按加底线后失败比例降序，同率按残留输单数、城市ID排序。原始列与过滤后列样本不同；unknown列不计作过滤成功。全部完整历史日期的基准分母及输单另见CSV。',
  '|城市|原失败/有效日|被65¢底线过滤的失败|历史未知失败|仍失败/保留日|保留后失败比例|同时过滤的赢家|',
  '|---|---:|---:|---:|---:|---:|---:|']
 for g in groups:lines.append(f"|{g['city']}|{g['baseline_losses']}/{g['baseline_days']}|{g['filtered_losses']}|{g['unknown_losses']}|{g['retained_losses']}/{g['retained_days']}|{g['retained_failure_rate']:.2%}|{g['removed_winners']}|")
 lines+=['','## 通过底线仍失败的具体日期',
  '|城市|市场日|首次触达（当地）|触达价¢|前60分钟最低¢|失败档→赢家档|首次有效跌破90¢延迟分钟|',
  '|---|---|---|---:|---:|---|---:|']
 for r in losses:
  if r['floor65_status']=='pass':lines.append(f"|{r['city']}|{r['market_date']}|{r['first_observed_local']}|{float(r['price'])*100:g}|{r['history_min_price_cents']:g}|{r['bucket']} → {r['winning_bucket']}|{r['first_drop_delay_minutes'] if r['first_drop_delay_minutes'] is not None else '未知'}|")
 lines+=['','## 可观察特点',
  f"131个可过滤失败的前60分钟最低价中位数为{statistics.median(r['history_min_price_cents'] for r in losses if r['floor65_status']=='filtered'):.2f}¢。这说明多数病例在首次90¢前一小时内曾明显低于65¢，但不能据此判断是预测误差还是实际升温。",
  '残留12个失败中9个结算到更高档、3个到更低档；其中3个首次触达发生在目标日前，不能归入当天午后升温。9个在首次触达后30分钟内已观测跌破90¢，中位延迟14.45分钟；这些是描述结果，不用结算后的价格作为入场过滤。',
  '成都残留2026-06-25，11:14触达91¢，此前最低86¢，最终25°C档输给27°C档。广州10例均过滤，不能用未过滤的8.40%失败比例代表带底线规则；不过仅保留14日，不代表未来安全。',
  '伊斯坦布尔残留2026-06-26（17:07，前最低65¢）及2026-10-17（15:19，前最低72¢），均最终高一档。后者也达到原92¢门槛。',
  '按统一条件过滤后保留630日、失败12日（1.90%）；同时排除1828个赢家，另有73日小时历史未知。不能仅说过滤了90%以上失败而忽略保留样本和过滤成本。',
  '下面只描述失败病例，不提供时段风险率；没有相应赢家时段分母，不能据此挑选安全交易时段。',
  '|城市|失败数|更高档结算|目标日前触达|目标日13–17时触达|有效跌破延迟中位分钟|30分钟内跌破/延迟可观察|',
  '|---|---:|---:|---:|---:|---:|---:|']
 for c in characteristics:
  lines.append(f"|{c['city']}|{c['failures']}|{c['higher']}|{c['before_target_day']}|{c['target_day_local_13_17']}|{c['median_drop_delay_minutes']:.2f}|{c['drop_within30_minutes']}/{c['drop_delay_known']}|")
 lines+=['', '失败案例时间分布及窗口最低价见failure_cases.csv；failure_minute_samples.csv保留145例各60个采样点，便于逐笔追溯。',
  '高于65¢仅证明此前显示价格的稳定性，不证明温度停止上升。结算高一档不等于已证实触发后真实升温；没有气象实测，不能归因到天气机制。首次跌破时间只是首次有效观测，价格缺口可能使它晚于真实发生时间。',
  '', '## 规范要求、当前实现、尚未完成',
  '规范要求实际closedTime、唯一赢家、完整新鲜面板；当前复用上一轮已独立验证的2662个首档事件和全样本窗口特征，逐份核对145个失败原始文件SHA256并独立重建8700个采样点。',
  '归档总范围仍为2025-12-04至2026-10-20、各城起止不同；完整城市时区和日期范围见../selected_18_first90_daily_audit/city_ranking.csv。原1047日缺口/无观测等排除保持不变，另列本次小时窗口未知。',
  '尚未完成近期归档、气象归因及真实盘口复现。历史显示价不是best ask、深度或VWAP；本报告不计算可成交收益、不承诺未来表现。',
  '专项诊断未注册前端，不是标准checkpoint城市回测交付。未改生产配置，未运行无关前端测试。',
  '复现：python3 scripts/audit_selected18_first90_floor65.py；验证记录见validation.json。']
 (OUT/'REPORT.md').write_text('\n'.join(lines)+'\n');print(json.dumps(totals,ensure_ascii=False))
if __name__=='__main__':main()
