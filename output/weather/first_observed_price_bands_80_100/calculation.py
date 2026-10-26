from pathlib import Path
import sys,json,gzip,re,csv,hashlib
from collections import Counter
from concurrent.futures import ProcessPoolExecutor,as_completed
from datetime import datetime,timezone
from zoneinfo import ZoneInfo
ROOT=Path('/Users/maxxie/Documents/Projects/Python/poly-lite/poly_data')
sys.path.insert(0,str(ROOT/'scripts'))
from download_polymarket_temperature_city_history import parse_time
from backtest_polymarket_weather_hybrid_threshold_grid import rank_favourite
SOURCE=ROOT/'output/weather/consensus_95_10_19'
OUT=ROOT/'output/weather/first_observed_price_bands_80_100'
BANDS=[(.80,.85),(.85,.90),(.90,.95),(.95,1.)]
def degree(title):
 title=title.replace('–','-').replace('−','-')
 m=re.fullmatch(r'\s*(-?\d+(?:\.\d+)?)(?:\s*-\s*-?\d+(?:\.\d+)?)?\s*°([CF])(?:\s+or\s+(?:below|above|lower|higher))?\s*',title)
 return (float(m[1]),m[2]) if m else None

def run(summary):
 city=json.loads(summary.read_text())['city'];records=[];audit=[];sources=[]
 for path in sorted((summary.parent/'days').glob('*.json.gz')):
  raw=path.read_bytes();p=json.loads(gzip.decompress(raw));day=path.name.removesuffix('.json.gz')
  a=dict(city_id=city['id'],market_date=day,source=str(path.relative_to(ROOT)),sha256=hashlib.sha256(raw).hexdigest(),price_points=sum(map(len,p['histories'].values())),exclusion=p['exclusion'],invalid_panel_timestamps_before_last_entry=0,observed_bands=[])
  audit.append(a)
  if p['exclusion']:continue
  meta=p['metadata'];winners=[m for m in meta if m['is_winner']=='true']
  if len(winners)!=1:a['exclusion']='no_unique_final_winner';continue
  start=parse_time(p['event'].get('startDate') or p['event'].get('creationDate'));close=parse_time(p['event'].get('closedTime'))
  if start is None or close is None or close<=start:a['exclusion']='invalid_actual_closed_time';continue
  winner=winners[0];wtemp=degree(winner['bucket_title']);order={m['yes_token']:degree(m['bucket_title']) for m in meta}
  if any(v is None for v in order.values()) or len({v[1] for v in order.values() if v})!=1:
   a['exclusion']='temperature_bucket_order_unverifiable';continue
  assert len({m['yes_token'] for m in meta})==len(meta)
  panel=[dict(token=m['yes_token'],title=m['bucket_title'],bucket_order=order[m['yes_token']][0],start_ts=start) for m in meta]
  updates={}
  for m in meta:
   for pt in p['histories'].get(m['yes_token'],[]):
    t=int(pt['t']);price=float(pt['p'])
    if start<=t<close and 0<=price<=1:updates.setdefault(t,[]).append((m['yes_token'],price))
  latest={};seen=set();invalid=0;valid=0;first_valid=None
  for t,changes in sorted(updates.items()):
   latest.update({token:(t,price) for token,price in changes})
   ranked=rank_favourite(panel,latest,t,300)
   if not ranked:invalid+=1;continue
   valid+=1
   if first_valid is None:first_valid=t
   selected=ranked[0];price=selected['price'];band=next((i for i,(low,high) in enumerate(BANDS) if low<=price<high),None)
   if band is None or band in seen:continue
   seen.add(band);won=selected['token']==winner['yes_token'];up=order[winner['yes_token']][0]>order[selected['token']][0]
   assert not(up and won)
   records.append(dict(city_id=city['id'],city=city['name_cn'],timezone=city['timezone'],market_date=day,band_index=band,band=f'{int(BANDS[band][0]*100)}–不足{int(BANDS[band][1]*100)}¢',entry_local=datetime.fromtimestamp(t,timezone.utc).astimezone(ZoneInfo(city['timezone'])).isoformat(),entry_price=price,entry_bucket=selected['title'],winning_bucket=winner['bucket_title'],final_winner_is_higher=up,failed=not won,stake_proxy_pnl_usd=1/price-1 if won else -1,invalid_panel_timestamps_before_entry=invalid,initial_panel_delay_seconds=first_valid-start,event_slug=p['event']['slug']))
   if len(seen)==4:break
  a.update(observed_bands=sorted(seen),invalid_panel_timestamps_before_last_entry=invalid,valid_panel_timestamps_scanned=valid,initial_panel_delay_seconds=first_valid-start if first_valid is not None else None)
  if valid==0:a['exclusion']='no_complete_fresh_panel'
 result=[]
 for i,(lo,hi) in enumerate(BANDS):
  rows=[r for r in records if r['band_index']==i];n=len(rows);up=sum(r['final_winner_is_higher'] for r in rows);loss=sum(r['failed'] for r in rows)
  assert len({r['market_date'] for r in rows})==n
  result.append(dict(city_id=city['id'],city=city['name_cn'],timezone=city['timezone'],price_band=f'{round(lo*100)}–不足{round(hi*100)}¢',valid_entries=n,upward_settlement_count=up,upward_settlement_rate=up/n if n else None,final_losses=loss,final_loss_rate=loss/n if n else None,total_stake_proxy_pnl_usd=sum(r['stake_proxy_pnl_usd'] for r in rows),mean_stake_proxy_pnl_usd=sum(r['stake_proxy_pnl_usd'] for r in rows)/n if n else None,entries_with_prior_invalid_panel=sum(r['invalid_panel_timestamps_before_entry']>0 for r in rows),archived_days=len(audit),metadata_or_panel_excluded_days=sum(bool(a['exclusion']) for a in audit),no_observed_entry_days=len(audit)-n))
 print(city['name_cn'],len(audit),'days',len(records),'observations',flush=True)
 return dict(city=city,market_date_range=dict(start=min(a['market_date'] for a in audit),end=max(a['market_date'] for a in audit)),grid=result,daily=records,audit=audit)

def write_csv(path,rows):
 with path.open('w',newline='') as f:
  w=csv.DictWriter(f,fieldnames=list(rows[0]));w.writeheader();w.writerows(rows)

def main():
 OUT.mkdir(exist_ok=True,parents=True)
 summaries=sorted(p for p in SOURCE.rglob('summary.json') if (p.parent/'days').is_dir());assert len(summaries)==19
 if '--repair-unicode' in sys.argv:
  old=json.loads((OUT/'summary.json').read_text())['cities']
  redo=[p for p in summaries if json.loads(p.read_text())['city']['id'] in [29,30,36]]
  with ProcessPoolExecutor(max_workers=3) as pool:updated=list(pool.map(run,redo))
  results=[r for r in old if r['city']['id'] not in [29,30,36]]+updated
 else:
  with ProcessPoolExecutor(max_workers=3) as pool:results=list(pool.map(run,summaries))
 results.sort(key=lambda r:r['city']['id']);grid=[g for r in results for g in r['grid']];daily=[d for r in results for d in r['daily']]
 assert sum(len(r['audit']) for r in results)==4342
 assert len({(r['city_id'],r['market_date'],r['band_index']) for r in daily})==len(daily)
 assert sum(a['price_points'] for r in results for a in r['audit'])==173999791
 write_csv(OUT/'all_cities_price_bands.csv',grid);write_csv(OUT/'daily_first_observed.csv',daily)
 result=dict(method='First observed fully fresh favourite panel per city-market-day per disjoint actual-price band, over all archived event times from startDate to actual closedTime; no checkpoint or local-time filter.',price_bands=['[.80,.85)','[.85,.90)','[.90,.95)','[.95,1.00)'],max_staleness_seconds=300,price_basis='Historical display-price proxy, not executable bid/ask/VWAP.',upward_definition='Final winning temperature bucket is strictly higher than the entry bucket; does not establish a post-entry METAR temperature increase.',gap_policy='Incomplete/stale panels are excluded as entry candidates. First means first observed eligible panel in the archive, not a verified first crossing in the real market. Prior invalid panels are flagged, never treated as no trade or success.',aggregation='Each band is an independent descriptive sample, at most one observation per city-market-day per band. Do not combine bands as a portfolio.',cities=results)
 (OUT/'summary.json').write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n')
 lines=['# 19城：每天每个价格区间首次有效观测', '', '口径：按用户确认，每城每市场日，每个区间只取首次出现的完整新鲜热门档面板；扫描市场开盘至实际closedTime之前的全部归档时间，不设14:00或其他当地时段过滤。区间按实际显示价分组，100¢结算价格不入场。每档每天最多一次，四档是独立描述性样本，不能合并为同一策略收益。','', '向上结算翻档率 = 最终赢家温度档严格高于入场档的次数 / 有效入场数。这是结算档位方向，不是METAR已证明入场后继续升温的概率。最终落败包括向上和向下结算。','', '每次固定1 USD显示价代理收益=y/p−1，未扣费用/滑点，不代表可成交收益。完整面板允许最长陈旧300秒；缺失/过旧面板不产生入场。首次指归档中首次有效观测，不保证真实市场首次触及；之前的数据缺口会单独记录，不当作未触及、未交易或成功。', '', '覆盖19城、4,342个城市市场日、173,999,791个原始价格点，复用已有归档，没有下载新数据。每城日期范围及IANA时区见summary.json。', '']
 for i in range(4):
  lines += [f"## {grid[i]['price_band']}",'','| 城市 | 有效入场数 | 向上结算翻档率 | 最终落败率 | 每笔$1累计代理收益 |','|---|---:|---:|---:|---:|']
  for r in results:
   g=r['grid'][i];n=g['valid_entries'];u=g['upward_settlement_count'];loss=g['final_losses']
   lines.append(f"| {g['city']} | {n} | {u/n:.2%} ({u}/{n}) | {loss/n:.2%} ({loss}/{n}) | ${g['total_stake_proxy_pnl_usd']:+.4f} |" if n else f"| {g['city']} | 0 | — | — | — |")
  lines.append('')
 lines += ['## 数据缺口与验证','','| 城市 | 归档日 | 元数据或全程面板不可用日 | 各区间入场前曾遇无效面板的记录数 |','|---|---:|---:|---|']
 for r in results:
  lines.append(f"| {r['city']['name_cn']} | {len(r['audit'])} | {sum(bool(a['exclusion']) for a in r['audit'])} | {' / '.join(str(g['entries_with_prior_invalid_panel']) for g in r['grid'])} |")
 lines += ['', '验证：19城×4档=76个统计单元；按城市日与区间唯一性检查通过；所有向上结算均为最终落败的子集；来源归档价格点总数及城市日数一致。逐日记录保存在daily_first_observed.csv，可核对时间、实际入场价、入场档、赢家档及缺口标记。','', '尚未完成：无法从显示价格与结算数据证明实际报文后升温；归档缺口无法还原真实首次触及。未做NWP/METAR生产条件回测，未更新2026-10-20之后数据。本轮仅输出研究数值，未修改现有源代码或前端注册，也未部署。']
 (OUT/'REPORT.md').write_text('\n'.join(lines)+'\n')
 (OUT/'calculation.py').write_bytes(Path(__file__).read_bytes())
 print('DONE',len(grid),'cells',len(daily),'entries',flush=True)
if __name__=='__main__':main()
