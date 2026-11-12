"""Small, explicit post-hoc rule comparison; not predictive validation."""
import csv,gzip,hashlib,json,math
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo
from audit_weather_price_tail_exit import write_csv
from audit_selected18_first90_floor65 import sample_hour
from download_polymarket_temperature_city_history import parse_time
ROOT=Path(__file__).resolve().parents[1];BASE=ROOT/'output/weather/selected_18_first90_floor65_audit';OUT=ROOT/'output/weather/selected_18_residual_rule_diagnostics'
LABELS={'base':'首次90¢＋前60分钟≥65¢','same_day':'仅目标城市当地目标日','daytime':'仅目标日当地10:00–不足17:00',
 'floor75':'前60分钟底线提高到75¢','recent85':'额外要求前10分钟一直≥85¢','daytime_recent85':'目标日10–17时＋前10分钟≥85¢'}

def predicates(r):
 local=datetime.fromisoformat(r['first_observed_local']);same=local.date().isoformat()==r['market_date'];daytime=same and 10<=local.hour<17
 recent=r['recent10_min_cents']>=85-1e-9
 return dict(base=True,same_day=same,daytime=daytime,floor75=float(r['history_min_price_cents'])>=75-1e-9,recent85=recent,daytime_recent85=daytime and recent)

def main():
 OUT.mkdir(exist_ok=True)
 with (BASE/'eligible_daily.csv').open() as f:rows=[r for r in csv.DictReader(f) if r['floor65_status']=='pass']
 hashes=json.loads((ROOT/'output/weather/selected_18_high_price_reversal_audit/input_fingerprints.json').read_text());features=[]
 with (BASE/'surviving_failures.csv').open() as f:previous={(r['city_id'],r['market_date']):r for r in csv.DictReader(f)}
 for index,r in enumerate(rows):
  raw=(ROOT/r['source']).read_bytes();assert hashlib.sha256(raw).hexdigest()==hashes[r['source']]
  p=json.loads(gzip.decompress(raw));entry=int(float(r['first_observed_ts']));start=parse_time(p['event'].get('startDate') or p['event'].get('creationDate'))
  samples=sample_hour(p['histories'],r['token'],entry,start,ZoneInfo(r['timezone']));assert all(s['full_panel_fresh'] for s in samples)
  minimum=min(s['target_price'] for s in samples)*100;assert abs(minimum-float(r['history_min_price_cents']))<1e-9
  r.update(recent10_min_cents=min(s['target_price'] for s in samples[-10:])*100,failed=r['failed']=='True')
  if r['failed']:assert abs(r['recent10_min_cents']-float(previous[r['city_id'],r['market_date']]['target_min_last10_cents']))<1e-9
  r.update({'accept_'+k:v for k,v in predicates(r).items()});features.append(r)
  if (index+1)%200==0:print('raw windows checked',index+1,flush=True)
 total_losses=sum(r['failed'] for r in features);total_winners=len(features)-total_losses;results=[];cityresults=[]
 for key,label in LABELS.items():
  for city_id in [None]+sorted({r['city_id'] for r in features},key=int):
   source=features if city_id is None else [r for r in features if r['city_id']==city_id]
   kept=[r for r in source if r['accept_'+key]];failed=sum(r['failed'] for r in kept);source_losses=sum(r['failed'] for r in source)
   g=dict(rule=key,label=label,source_days=len(source),source_losses=source_losses,kept_days=len(kept),kept_losses=failed,
     failure_rate=failed/len(kept) if kept else None,filtered_losses=source_losses-failed,
     filtered_winners=sum(not r['failed'] for r in source)-len(kept)+failed,
     retained_fraction=len(kept)/len(source),
     total_display_proxy_usd=math.fsum(int(not r['failed'])/float(r['price'])-1 for r in kept))
   g['mean_display_proxy_usd']=g['total_display_proxy_usd']/len(kept) if kept else None
   if city_id is None:results.append(g)
   else:cityresults.append(dict(city_id=city_id,city=source[0]['city'],**g))
 results.sort(key=lambda r:(r['failure_rate'] if r['failure_rate'] is not None else 1,-r['kept_days']))
 cityresults.sort(key=lambda r:(list(LABELS).index(r['rule']),-(r['failure_rate'] if r['failure_rate'] is not None else -1),int(r['city_id'])))
 failures=[r for r in features if r['failed']]
 failures.sort(key=lambda r:(r['city'],r['market_date']))
 write_csv(OUT/'rule_comparison.csv',results);write_csv(OUT/'city_rule_comparison.csv',cityresults);write_csv(OUT/'failure_rule_matrix.csv',failures);write_csv(OUT/'all_features.csv',features)
 summary=dict(parameters=dict(cohort='630 first90 days with complete prior hour >=65c',threshold_cents=90,reentry=False,wait=False,
  timer='no delayed entry; filters only at original first90 timestamp',fidelity_minutes=1,staleness_seconds=300,lookback_minutes=60,
  rules=LABELS,caution='post-hoc descriptive comparisons, no training/test split, no optimized rule selected'),results=results)
 (OUT/'summary.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2)+'\n')
 fp={str(p.relative_to(ROOT)):hashlib.sha256(p.read_bytes()).hexdigest() for p in [BASE/'eligible_daily.csv',BASE/'surviving_failures.csv',ROOT/'next/weather-entry/markets.ts']}
 (OUT/'input_fingerprints.json').write_text(json.dumps(fp,indent=2)+'\n')
 assert len(features)==630 and total_losses==12 and len({(r['city_id'],r['market_date']) for r in features})==630
 for r in results:assert r['filtered_losses']+r['kept_losses']==12 and r['filtered_winners']+r['kept_days']-r['kept_losses']==618
 (OUT/'validation.json').write_text(json.dumps(dict(passed=True,raw_windows_checked=630,raw_minute_samples_checked=37800,
  twelve_failed_recent10_features_reconciled=True,all_rule_partitions_reconciled=True),indent=2)+'\n')
 lines=['# 12个残留失败：可观察特征与小范围规则对照','',
  '主要发现：单纯抬高历史底线并未降低本样本失败比例。整小时75¢为2.05%，最近10分钟85¢为3.24%，原65¢基准为1.90%；条件更严也会误过滤大量赢家。',
  '目标日10–17时对照留下442日、6次失败（1.36%），但同时过滤182个赢家，且该时段是在看过案例后检视，不能称生产安全时段。剩余失败为开普敦8月30日、芝加哥9月27日、成都6月25日、巴拿马城9月23日、伊斯坦布尔10月17日、洛杉矶8月9日（均2026年）。','',
  '只在固定630个已满足“首次90多¢＋前60分钟≥65¢”的城市日上比较，不重试、不等待、不提高触发门槛后重新寻找入场。6行包含基准、4个单独条件和1个明确组合；各行是独立规则，不能叠加交易或过滤数。',
  '这些条件在看过失败案例后提出，只是全样本描述性比较，不是验证未来胜率，也没有选出可直接部署的最优规则。保留日期为0不能称零失败安全。',
  '全部城市统一90¢，不是各城市生产门槛；显示价格不是卖一。生产买一/价差/上限/预算/成交和恢复分支均不能由现有价格归档复现。',
  '', '## 规则对照（按剩余失败比例升序，同率保留样本多者优先）',
  '|额外条件|保留日|剩余失败|失败比例|过滤失败|同时过滤赢家|',
  '|---|---:|---:|---:|---:|---:|']
 for r in results:lines.append(f"|{r['label']}|{r['kept_days']}|{r['kept_losses']}|{r['failure_rate']:.2%}|{r['filtered_losses']}|{r['filtered_winners']}|")
 lines+=['','## 芝加哥三例不是同一种风险',
  '|市场日|触发当地时间|前60分钟最低|前10分钟最低|结算变化|',
  '|---|---|---:|---:|---|']
 for r in failures:
  if r['city']=='芝加哥':lines.append(f"|{r['market_date']}|{r['first_observed_local']}|{float(r['history_min_price_cents']):g}¢|{r['recent10_min_cents']:g}¢|{r['bucket']} → {r['winning_bucket']}|")
 lines+=['',
  '2月26日是目标日凌晨、向低温档结算；4月20日市场在前一天就触发；9月27日是当地14:27触发，前一小时最低67.5¢、前10分钟最低71¢，最终向高温档结算。不能把三笔都解释成午后突然升温。',
  '当前仓库markets.ts的候选发现默认覆盖过去1日至未来7日，parseMarket只判断是否开放，不强制目标日才交易。因而“只处理当天市场”是独立的生产语义约束；这里未核实服务器部署版和参数。',
  '', '## 哪些特征值得研究',
  '1. 目标日期与当地时间：若产品意图是当天扫尾，应明确是否允许提前交易未来天气。这条比按某城市历史输单事后拉黑更容易解释。10–17时只是统一对照，并非各城市升温结束时间。',
  '2. 临近触发的价格稳定性：原60分钟65¢允许目标档最近10分钟仍处于70多¢、随后短暂冲到90¢。额外10分钟85¢是检查这类路径的一个固定示例，不证明该参数最好。',
  '3. 单纯抬高整小时底线：已存在最低86¢/87¢仍失败的病例，不能假定底线越高就一定防翻盘。需要看过滤掉的赢家和仍留下的失败。',
  '4. 真正的温度边界风险：需要当时可得的指定结算站观测、当日已观测最高温、当前温度距档位上沿、最近观测趋势及数据新鲜度。当前归档不能评估这些条件，不给出未验证的安全温差或等待时间。',
  '即使候选条件排除了这12例中的部分，也不能将其当作生产亏损减少的承诺。触发后跌破/最终赢家只作结果解释，不进入入场过滤。',
  '', '## 每笔失败的规则矩阵',
  '|城市|市场日|当天|当天10–17时|整小时75¢|最近10分钟85¢|时段＋最近10分钟|',
  '|---|---|---|---|---|---|---|']
 for r in failures:
  flags=['通过' if r['accept_'+k] else '过滤' for k in ['same_day','daytime','floor75','recent85','daytime_recent85']]
  lines.append('|'+ '|'.join([r['city'],r['market_date']]+flags)+'|')
 lines+=['','## 验证、覆盖与未完成',
  '逐份SHA256校验并独立重建630日共37800个历史分钟采样，前60分钟最低价与上轮一致，12个失败的前10分钟特征也与先前结果一致。各规则赢家/输单分区对账通过。',
  '规范要求缺口显式剔除、实际closedTime与唯一赢家；沿用已验证首90¢基准。样本仅为原2662有效日中小时条件通过的630日，其余不被假定安全。各城市时区、市场日、原始路径见all_features.csv。',
  '尚未完成气象观测补齐、当前实盘完整复现及前端注册；此专项不是标准checkpoint回测交付。未改生产配置、未下单；无前端变更，未跑前端测试。',
  '复现：python3 scripts/analyze_selected18_residual_failure_rules.py。规则比较CSV也保留固定1 USD显示价代理累计收益作诊断，不能视为可成交收益。']
 (OUT/'REPORT.md').write_text('\n'.join(lines)+'\n');print(json.dumps(results,ensure_ascii=False))
if __name__=='__main__':main()
