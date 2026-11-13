"""Local-hour descriptive denominators for the unfiltered first90 daily cohort."""
import csv,hashlib,json
from collections import defaultdict
from datetime import datetime
from pathlib import Path
from audit_weather_price_tail_exit import write_csv
ROOT=Path(__file__).resolve().parents[1];BASE=ROOT/'output/weather/selected_18_first90_daily_audit';OUT=ROOT/'output/weather/selected_18_first90_local_hours'
def stats(rows):
 n=len(rows);loss=sum(r['failed']=='True' for r in rows)
 return dict(eligible_days=n,failed_days=loss,failure_rate=loss/n if n else None)
def main():
 OUT.mkdir(exist_ok=True)
 with (BASE/'daily.csv').open() as f:rows=[r for r in csv.DictReader(f) if r['status']=='eligible']
 hourly=defaultdict(list);cityhour=defaultdict(list);offsets=defaultdict(list)
 for r in rows:
  t=datetime.fromisoformat(r['first_observed_local']);offset=int(r['target_day_offset']);assert (t.date()-datetime.fromisoformat(r['market_date']).date()).days==offset
  offsets[offset].append(r);hourly[offset,t.hour].append(r);cityhour[r['city_id'],offset,t.hour].append(r)
 globalrows=[dict(target_day_offset=o,local_hour=h,**stats(a)) for (o,h),a in sorted(hourly.items())]
 cityrows=[dict(city_id=int(cid),city=a[0]['city'],timezone=a[0]['timezone'],target_day_offset=o,local_hour=h,**stats(a)) for (cid,o,h),a in sorted(cityhour.items(),key=lambda kv:(int(kv[0][0]),kv[0][1],kv[0][2]))]
 offsetrows=[dict(target_day_offset=o,**stats(a)) for o,a in sorted(offsets.items())]
 overview=[]
 for cid in sorted({r['city_id'] for r in cityrows}):
  same=[r for r in cityrows if r['city_id']==cid and r['target_day_offset']==0]
  maxcount=max(r['failed_days'] for r in same)
  tops=[r for r in same if r['failed_days']==maxcount and maxcount>0]
  overview.append(dict(city_id=cid,city=same[0]['city'],same_day_count=sum(r['eligible_days'] for r in same),same_day_failures=sum(r['failed_days'] for r in same),
   peak_loss_count_hours='；'.join(f"{r['local_hour']:02d}:00–{r['local_hour']+1:02d}:00 {r['failed_days']}/{r['eligible_days']} ({r['failure_rate']:.2%})" for r in tops)))
 overview.sort(key=lambda r:(-r['same_day_failures'],r['city_id']))
 write_csv(OUT/'local_hour_summary.csv',globalrows);write_csv(OUT/'city_local_hour_summary.csv',cityrows);write_csv(OUT/'relative_day_summary.csv',offsetrows);write_csv(OUT/'city_failure_concentration.csv',overview)
 assert len(rows)==2662 and sum(r['failed']=='True' for r in rows)==145
 assert sum(r['eligible_days'] for r in globalrows)==sum(r['eligible_days'] for r in cityrows)==2662
 assert sum(r['failed_days'] for r in globalrows)==sum(r['failed_days'] for r in cityrows)==145
 same=[r for r in globalrows if r['target_day_offset']==0]
 lines=['# 未加65¢过滤：18城首次90多¢触达的当地时间分布','',
  '沿用每城市日第一次90–不足100¢档位，不换档、不重入、不加历史底线。当地小时指首次触达的观察时刻，不是价格跌破时间，也不是实际温度变化时间。所有比例分母是相同时段的有效城市日，不只数失败。',
  '目标日当天、目标日前及之后分开统计。下表合并18城，各小时城市构成、季节和日期范围不同，不能把合并比例直接套到某个城市或当作未来安全时段。','',
  '## 目标日当天：按当地时钟排列',
  '|当地时段|有效城市日|失败日|失败比例|','|---|---:|---:|---:|']
 for r in same:lines.append(f"|{r['local_hour']:02d}:00–{r['local_hour']+1:02d}:00|{r['eligible_days']}|{r['failed_days']}|{r['failure_rate']:.2%}|")
 lines+=['','## 各城市失败次数最多的小时',
  '按当天失败总数降序；同城并列小时全部列出。这里找的是失败数量集中点，不是最高风险排名。单小时样本少，必须一起看分母。',
  '|城市|当天失败/有效日|失败次数最多的当地小时（失败/有效日）|','|---|---:|---|']
 for r in overview:lines.append(f"|{r['city']}|{r['same_day_failures']}/{r['same_day_count']}|{r['peak_loss_count_hours']}|")
 lines+=['','## 相对目标日', '|触达日期相对目标日|有效城市日|失败日|失败比例|','|---:|---:|---:|---:|']
 for r in offsetrows:lines.append(f"|{r['target_day_offset']}|{r['eligible_days']}|{r['failed_days']}|{r['failure_rate']:.2%}|")
 lines+=['','## 验证与限制',
  '已复核2662个唯一城市日、145次失败的分组总数，并验证时间戳的当地日期与target_day_offset一致。源文件及SHA256见validation.json。各城市全部小时分母在city_local_hour_summary.csv。',
  '原始3709归档城市日中的1047日仍因数据缺口、未观测触达或基础问题排除；本报告没有把这些日期填为未失败。归档起止与IANA时区见上一轮city_ranking.csv，最晚2026-10-20，不含近期新增日期。',
  '规范要求实际closedTime、唯一赢家、新鲜面板，沿用已验证源审计；当前仅新增描述性聚合，不涉及价格回放改动。尚未补齐气象和盘口数据，不能将时间相关性解释为异常升温的因果证明。',
  '没有选择新入场参数、没有修改生产、没有注册前端；不是标准城市checkpoint回测交付。仅验证聚合和文件格式，不运行无关前端测试。',
  '复现：python3 scripts/summarize_selected18_first90_local_hours.py。']
 (OUT/'REPORT.md').write_text('\n'.join(lines)+'\n')
 (OUT/'validation.json').write_text(json.dumps(dict(passed=True,unique_city_days=len({(r['city_id'],r['market_date']) for r in rows}),eligible_days=2662,failed_days=145,local_date_offsets_checked=True,city_and_global_group_sums_checked=True,source=str((BASE/'daily.csv').relative_to(ROOT)),source_sha256=hashlib.sha256((BASE/'daily.csv').read_bytes()).hexdigest()),indent=2)+'\n')
 print(json.dumps(overview,ensure_ascii=False))
if __name__=='__main__':main()
