"""Fixed first-touch diagnostic: current nine city thresholds, 65c versus 55c."""
import csv,gzip,hashlib,json,math,re
from pathlib import Path
from zoneinfo import ZoneInfo
from audit_weather_price_tail_exit import write_csv
from backtest_asia_entry_1h_floor45 import lookback_hour,prepared_series
from download_polymarket_temperature_city_history import parse_time
ROOT=Path(__file__).resolve().parents[1];OUT=ROOT/'output/weather/selected_9_floor65_vs55'
def read(p):
 with p.open() as f:return list(csv.DictReader(f))
def stats(rows):
 losses=sum(r['failed'] for r in rows);total=math.fsum(int(not r['failed'])/float(r['entry_price'])-1 for r in rows)
 return dict(trades=len(rows),losses=losses,failure_rate=losses/len(rows) if rows else None,total_proxy_usd=total,mean_proxy_usd=total/len(rows) if rows else None)
def main():
 OUT.mkdir(exist_ok=True);code=(ROOT/'next/weather-entry/strategy.ts').read_text();config=dict((int(a),int(b)) for a,b in re.findall(r'\[(\d+), (\d+)\]',code.split('export const cities')[0]));assert len(config)==9
 parent=json.loads((ROOT/'output/weather/selected_18_cities_entry_1h_floor65/summary.json').read_text());old=read(ROOT/'output/weather/selected_18_cities_entry_1h_floor65/selected_daily.csv');daily=[];grids=[];extra=[];fingerprints={};checked=0
 for c in parent['cities']:
  cid=c['city_id']
  if cid not in config:continue
  path=ROOT/c['source_study']/'cities'/str(cid)/'entry_decisions.csv';fingerprints[str(path.relative_to(ROOT))]=hashlib.sha256(path.read_bytes()).hexdigest()
  inv=json.loads((ROOT/f'output/weather/first_observed_price_bands_47_cities/cities/{cid}.json').read_text());audit={a['market_date']:a for a in inv['audit']};rows=[]
  for x in read(path):
   if int(x['threshold_cents'])!=config[cid]:continue
   valid=x['base_status']=='trade' and x['history_complete']=='True';minimum=float(x['history_min_price_cents']) if valid else None
   r=dict(city_id=cid,city=c['city'],timezone=c['timezone'],**x,failed=x['final_winner']=='False',comparable=valid,
    buy65=valid and minimum>=65-1e-9,buy55=valid and minimum>=55-1e-9)
   rows.append(r)
   if r['buy55'] and not r['buy65']:
    a=audit[x['market_date']];raw=(ROOT/a['source']).read_bytes();assert hashlib.sha256(raw).hexdigest()==a['sha256'];fingerprints[a['source']]=a['sha256']
    p=json.loads(gzip.decompress(raw));start=parse_time(p['event'].get('startDate') or p['event'].get('creationDate'));close=parse_time(p['event']['closedTime']);h=lookback_hour(prepared_series(p['histories'],start,close),x['token'],int(float(x['entry_ts'])),start)
    assert h['history_complete'] and abs(h['history_min_price_cents']-minimum)<1e-9
    winner=next(m for m in p['metadata'] if m['is_winner']=='true');assert r['failed']==(winner['yes_token']!=x['token']);r['winning_bucket']=winner['bucket_title'];r['source']=a['source'];extra.append(r);checked+=1
  a=stats([r for r in rows if r['buy65']]);b=stats([r for r in rows if r['buy55']]);add=stats([r for r in rows if r['buy55'] and not r['buy65']])
  oldbuys=[x for x in old if int(x['city_id'])==cid and x['status']=='buy_hold'];assert {(r['market_date'],r['token']) for r in rows if r['buy65']}=={(r['market_date'],r['token']) for r in oldbuys}
  grids.append(dict(city_id=cid,city=c['city'],timezone=c['timezone'],threshold_cents=config[cid],start=c['market_date_start'],end=c['market_date_end'],archived_days=len(rows),comparable_days=sum(r['comparable'] for r in rows),excluded_days=sum(not r['comparable'] for r in rows),
   **{'floor65_'+k:v for k,v in a.items()},**{'floor55_'+k:v for k,v in b.items()},**{'added_'+k:v for k,v in add.items()}));daily.extend(rows)
 grids.sort(key=lambda r:(-r['added_losses'],-(r['added_failure_rate'] or 0),r['city_id']))
 totals=dict(archived_days=len(daily),comparable_days=sum(r['comparable'] for r in daily),floor65=stats([r for r in daily if r['buy65']]),floor55=stats([r for r in daily if r['buy55']]),added=stats(extra))
 write_csv(OUT/'city_comparison.csv',grids);write_csv(OUT/'daily.csv',daily);write_csv(OUT/'added_trades.csv',extra);write_csv(OUT/'added_losses.csv',[r for r in extra if r['failed']])
 summary=dict(parameters=dict(floors_cents=[65,55],entry_thresholds=config,lookback_minutes=60,sample_seconds=60,staleness_seconds=300,fidelity_minutes=1,stake_usd=1,mode='first archived touch only; fail filter means skip day; no rolling wait',stop='actual closedTime exclusive'),totals=totals,cities=grids)
 (OUT/'summary.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2)+'\n');fingerprints['next/weather-entry/strategy.ts']=hashlib.sha256(code.encode()).hexdigest();(OUT/'input_fingerprints.json').write_text(json.dumps(fingerprints,indent=2)+'\n')
 (OUT/'validation.json').write_text(json.dumps(dict(passed=True,all_65_buys_reconciled=True,all_additional_raw_windows_checked=checked,additional_losses=totals['added']['losses']),indent=2)+'\n')
 lines=['# 现9城：前60分钟65¢与55¢对比','',
  '固定当前9城各自入场门槛，使用同一全样本、同一首次归档触达时刻。仅放宽前60分钟底线，不等待、不重试；缺口显式排除。此为原首次触达口径诊断，不是当前滚动等待生产的完整复现。',
  '|底线|笔数|输单|失败率|累计代理USD|每笔代理USD|','|---|---:|---:|---:|---:|---:|',
  *[f"|{label}|{totals[key]['trades']}|{totals[key]['losses']}|{totals[key]['failure_rate']:.2%}|{totals[key]['total_proxy_usd']:.4f}|{totals[key]['mean_proxy_usd']:.4f}|" for label,key in [('65¢','floor65'),('55¢','floor55'),('新增部分','added')]],'',
  '按新增输单数降序，同数按新增机会失败比例降序。','',
  '|城市|入场¢|65¢笔数/输单|55¢笔数/输单|新增笔数/输单|65¢失败率|55¢失败率|',
  '|---|---:|---:|---:|---:|---:|---:|']
 for r in grids:lines.append(f"|{r['city']}|{r['threshold_cents']}|{r['floor65_trades']}/{r['floor65_losses']}|{r['floor55_trades']}/{r['floor55_losses']}|{r['added_trades']}/{r['added_losses']}|{r['floor65_failure_rate']:.2%}|{r['floor55_failure_rate']:.2%}|")
 lines+=['','## 新增失败日期','|城市|市场日|入场当地时间|入场价¢|前60分钟最低¢|档位→赢家|','|---|---|---|---:|---:|---|']
 ranking={r['city_id']:i for i,r in enumerate(grids)}
 for r in sorted(extra,key=lambda r:(ranking[r['city_id']],r['market_date'])):
  if r['failed']:lines.append(f"|{r['city']}|{r['market_date']}|{r['entry_local']}|{float(r['entry_price'])*100:g}|{float(r['history_min_price_cents']):g}|{r['bucket']}→{r['winning_bucket']}|")
 lines+=['','## 规范、覆盖与限制',
  f"归档{len(daily)}城市日，其中{totals['comparable_days']}日首次触达及小时窗口可判断；各城日期和IANA时区见city_comparison.csv。未知日期不算无交易；开盘左截断沿用源审计。",
  '规范要求实际closedTime、唯一赢家、完整新鲜面板；当前复用已验证小时特征，逐份校验全部新增机会的原始文件SHA256并重建窗口、结算，65¢结果与原冻结配置完全对账。',
  '统一固定1 USD，收益=y/p−1，仅显示价代理，非best ask/深度/VWAP，不含费用滑点。各城累计及每笔均值见CSV；不搜索最优参数，不拆训练/样本外。',
  '尚未完成：55¢与65¢当前滚动等待状态机对比、盘口及真实成交验证、近期数据补齐、前端注册。本专项不是标准checkpoint城市回测交付。未修改生产配置。',
  '复现：python3 scripts/compare_selected9_floor55.py；未运行前端测试，因为只新增离线研究脚本。']
 (OUT/'REPORT.md').write_text('\n'.join(lines)+'\n');print(json.dumps(totals,ensure_ascii=False))
if __name__=='__main__':main()
