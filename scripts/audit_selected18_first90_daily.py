"""One first archived >=90c bucket per city-market-day, no entry filters."""
import csv,gzip,hashlib,json
from bisect import bisect_right
from collections import Counter,defaultdict
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo
from audit_weather_price_tail_exit import intervals,intersect,missing_seconds,write_csv
from download_polymarket_temperature_city_history import parse_time
from restore_weather_price_archives import metadata_error
ROOT=Path(__file__).resolve().parents[1];BASE=ROOT/'output/weather/selected_18_high_price_reversal_audit';OUT=ROOT/'output/weather/selected_18_first90_daily_audit'

def read(path):
 with path.open() as f:return list(csv.DictReader(f))

def select_first(rows):
 if not rows:return 'no_observed_touch',None
 t=min(float(r['first_observed_ts']) for r in rows);first=[r for r in rows if float(r['first_observed_ts'])==t]
 if len(first)!=1:return 'ambiguous_first_touch',None
 r=first[0]
 if r['panel_fresh']!='True':return 'first_panel_incomplete_or_stale',r
 if float(r['price'])==1:return 'first_at_100',r
 return 'eligible',r

def fresh(series,t):
 return all((i:=bisect_right(ts,t)-1)>=0 and t-ts[i]<=300 for ts,ps in series.values())

def drop_diagnostic(series,token,entry,close):
 ts,ps=series[token];stale_drops=0
 for t,p in zip(ts,ps):
  if entry<t<close and p<.9:
   if fresh(series,t):return dict(drop_status='observed_drop',first_drop_ts=t,first_drop_price=p,stale_drop_observations=stale_drops)
   stale_drops+=1
 panel=[(entry,close)]
 for ts,ps in series.values():panel=intersect(panel,intervals(zip(ts,ps),entry,close))
 gap=missing_seconds(panel,entry,close)
 return dict(drop_status='unknown_path_gaps' if gap else 'no_observed_drop_complete_path',post_entry_panel_gap_seconds=gap,stale_drop_observations=stale_drops)

def main():
 OUT.mkdir(exist_ok=True)
 source_hashes=json.loads((BASE/'input_fingerprints.json').read_text());byday=defaultdict(list)
 for r in read(BASE/'threshold_touches.csv'):
  if r['threshold_cents']=='90':byday[r['city_id'],r['market_date']].append(r)
 prior=read(BASE/'daily_audit.csv');rows=[];checked=0
 for index,a in enumerate(prior):
  r=dict(city_id=int(a['city_id']),city=a['city'],market_date=a['market_date'],source=a['source'],opening_delay_seconds=a['opening_delay_seconds'])
  rows.append(r)
  if a['exclusion']:r['status']='base:'+a['exclusion'];continue
  status,first=select_first(byday[a['city_id'],a['market_date']]);r['status']=status
  if first:
   for k in ('timezone','token','first_observed_ts','first_observed_local','target_day_offset','price','bucket','winning_bucket','winner_rank_delta','direction','event_slug'):r[k]=first[k]
   r['failed']=first['failed']=='True'
  if status!='eligible':continue
  raw=(ROOT/a['source']).read_bytes();assert hashlib.sha256(raw).hexdigest()==source_hashes[a['source']]
  p=json.loads(gzip.decompress(raw));assert not metadata_error(p['metadata']);start=parse_time(p['event'].get('startDate') or p['event'].get('creationDate'));close=parse_time(p['event']['closedTime']);entry=float(first['first_observed_ts'])
  # Independently verify global first timestamp, unique token, price, panel and outcome.
  minimum=None;hits=[];series={}
  for token,values in p['histories'].items():
   points=sorted((x['t'],x['p']) for x in values if start<=x['t']<close)
   series[token]=([x[0] for x in points],[x[1] for x in points])
   for t,price in points:
    if price>=.9:
     if minimum is None or t<minimum:minimum=t;hits=[(token,price)]
     elif t==minimum:hits.append((token,price))
     break
  assert minimum==entry and len(hits)==1 and hits[0]==(first['token'],float(first['price'])) and fresh(series,entry)
  winner=next(m['yes_token'] for m in p['metadata'] if m['is_winner']=='true');assert r['failed']==(first['token']!=winner)
  r.update(drop_diagnostic(series,first['token'],entry,close));r['closed_local']=datetime.fromtimestamp(close,ZoneInfo(first['timezone'])).isoformat()
  if r.get('first_drop_ts'):r['first_drop_local']=datetime.fromtimestamp(r['first_drop_ts'],ZoneInfo(first['timezone'])).isoformat()
  checked+=1
  if index%250==0:print('checked',index+1,'/',len(prior),flush=True)
 cities=[]
 for cid in sorted({r['city_id'] for r in rows}):
  subset=[r for r in rows if r['city_id']==cid];valid=[r for r in subset if r['status']=='eligible'];n=len(valid);losses=[r for r in valid if r['failed']];drops=Counter(r['drop_status'] for r in valid)
  cities.append(dict(city_id=cid,city=subset[0]['city'],timezone=valid[0]['timezone'],start=min(r['market_date'] for r in subset),end=max(r['market_date'] for r in subset),
   archived_days=len(subset),eligible_days=n,failed_days=len(losses),failure_rate=len(losses)/n if n else None,
   higher_winner_days=sum(r['direction']=='higher' for r in losses),adjacent_higher_days=sum(int(r['winner_rank_delta'])==1 for r in losses),
   observed_drop_days=drops['observed_drop'],observed_drop_fraction_lower_bound=drops['observed_drop']/n if n else None,
   no_drop_complete_path_days=drops['no_observed_drop_complete_path'],unknown_drop_path_days=drops['unknown_path_gaps'],
   excluded_days=len(subset)-n,**dict(Counter(r['status'] for r in subset if r['status']!='eligible'))))
 cities.sort(key=lambda g:(-g['failure_rate'] if g['failure_rate'] is not None else 1,g['city_id']))
 for rank,g in enumerate(cities,1):g['rank']=rank
 write_csv(OUT/'city_ranking.csv',cities);write_csv(OUT/'daily.csv',rows)
 rank={g['city_id']:g['rank'] for g in cities};losses=sorted([r for r in rows if r['status']=='eligible' and r['failed']],key=lambda r:(rank[r['city_id']],r['market_date']))
 write_csv(OUT/'loss_cases.csv',losses)
 counts=Counter(r['status'] for r in rows)
 summary=dict(parameters=dict(threshold_cents=90,unit='one city-market-day, first archived bucket only',fidelity_minutes=1,max_staleness_seconds=300,
   start='event start including pre-target-day observations',stop='actual closedTime exclusive',history_floor_filter=False,reentry=False,at_100='separate exclusion',
   stale_first='exclude entire day; never substitute later touch',drop='subsequent target price <.90 with fresh full panel; absent observations with gaps are unknown'),
  totals=dict(archived_days=len(rows),eligible_days=checked,failed_days=len(losses),statuses=dict(counts)),cities=cities)
 (OUT/'summary.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2)+'\n')
 inputs=[BASE/'threshold_touches.csv',BASE/'daily_audit.csv',BASE/'input_fingerprints.json']
 (OUT/'input_fingerprints.json').write_text(json.dumps({str(p.relative_to(ROOT)):hashlib.sha256(p.read_bytes()).hexdigest() for p in inputs},indent=2)+'\n')
 validation=dict(passed=True,one_row_per_city_day=len({(r['city_id'],r['market_date']) for r in rows})==len(rows),raw_eligible_days_rechecked=checked,
   unique_first_touch_price_freshness_and_settlement_checked=True,excluded_selection_from_previously_validated_all_token_touches=True)
 assert validation['one_row_per_city_day'];assert sum(g['failed_days'] for g in cities)==len(losses)
 (OUT/'validation.json').write_text(json.dumps(validation,indent=2)+'\n')
 lines=['# 18城首个90多¢档位：每天一次的翻盘统计','',
  '按最终失败比例降序；同率按城市ID排序。每个城市市场日锁定归档第一个达到≥90¢的档位，之后不换档、不重复计数。主样本首次价格必须<100¢。不加前60分钟65¢底线，不模拟下单。',
  '最终失败=锁定档不是唯一结算赢家；向上翻盘=最终赢家温度档更高。相邻高档指挂牌顺序相邻，不必然等于1°C/1°F，不证明实际温度在触发之后才上升。',
  '首次面板不完整/价格陈旧超过300秒、同刻多档触发、首见100¢均单列，绝不以之后的合格触发替代。归档开盘左截断仍存在，“首个”仅指归档首次观测。','',
  '|排名|城市|有效城市日|最终失败日|失败比例|向上翻盘日|其中相邻高档|',
  '|---:|---|---:|---:|---:|---:|---:|']
 for g in cities:lines.append(f"|{g['rank']}|{g['city']}|{g['eligible_days']}|{g['failed_days']}|{g['failure_rate']:.2%}|{g['higher_winner_days']}|{g['adjacent_higher_days']}|")
 lines+=['','## 跌破90¢：辅助指标',
  '跌破90¢包含短暂回撤后最终获胜，不能叫最终翻盘。表中已观测比例=有效观测跌破日/主样本有效日，是归档观测下限，不将轨迹缺口当作未跌破。未观测跌破且有面板缺口者为未知；即使全程新鲜，1分钟粒度也无法排除采样间短暂跌破。','',
  '|城市|已观测跌破日|已观测比例（下限）|完整轨迹未观测跌破|未观测且轨迹有缺口|',
  '|---|---:|---:|---:|---:|']
 for g in cities:lines.append(f"|{g['city']}|{g['observed_drop_days']}|{g['observed_drop_fraction_lower_bound']:.2%}|{g['no_drop_complete_path_days']}|{g['unknown_drop_path_days']}|")
 lines+=['','## 覆盖、规范与限制',f"归档{len(rows)}城市日；有效{checked}日；失败{len(losses)}日。日期分类：{dict(counts)}。",'',
  '|城市|IANA时区|起止市场日|归档日|排除日|','|---|---|---|---:|---:|']
 for g in cities:lines.append(f"|{g['city']}|{g['timezone']}|{g['start']}～{g['end']}|{g['archived_days']}|{g['excluded_days']}|")
 lines+=['',
  '规范要求实际closedTime、唯一赢家和面板完整性。当前实现复用经验证的全档首次触达表，独立从原始归档重查全部主样本的全局首次时间、档位、价格、新鲜度和结算；时间按目标城市IANA时区解释。',
  '尚未完成近期数据、历史盘口与气象解释；这是描述性风险审计，没有收益排序或参数选择，不能将失败比例直接解释为实盘或未来概率。历史显示价不是best ask/深度/VWAP。',
  '本专项不是标准10–17时checkpoint回测，前端注册未完成，不称完整城市回测交付。未修改生产配置、未下单。',
  '复现：python3 scripts/audit_selected18_first90_daily.py；测试：python3 -m unittest discover -s scripts -p test_selected18_first90_daily.py。未运行前端测试，因为无应用代码变更。',
  '', '[城市排序](city_ranking.csv) · [逐日状态](daily.csv) · [有效失败病例](loss_cases.csv) · [验证记录](validation.json)']
 (OUT/'REPORT.md').write_text('\n'.join(lines)+'\n');print(json.dumps(summary['totals'],ensure_ascii=False))
if __name__=='__main__':main()
