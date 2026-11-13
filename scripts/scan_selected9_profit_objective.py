"""First-touch full-sample parameter comparison and hypothetical cost stress."""
import csv,hashlib,json,math,re
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1];OUT=ROOT/'output/weather/selected_9_profit_objective_scan'
def main():
 OUT.mkdir(exist_ok=True);parent=json.loads((ROOT/'output/weather/selected_18_cities_entry_1h_floor65/summary.json').read_text());code=(ROOT/'next/weather-entry/strategy.ts').read_text();conf=dict((int(a),int(b)) for a,b in re.findall(r'\[(\d+), (\d+)\]',code.split('export const cities')[0]));assert len(conf)==9
 features={};coverage=[];hashes={}
 for c in parent['cities']:
  cid=c['city_id']
  if cid not in conf:continue
  path=ROOT/c['source_study']/'cities'/str(cid)/'entry_decisions.csv';hashes[str(path.relative_to(ROOT))]=hashlib.sha256(path.read_bytes()).hexdigest()
  with path.open() as f:rows=list(csv.DictReader(f))
  common=set.intersection(*[{r['market_date'] for r in rows if int(r['threshold_cents'])==q and r['base_status']=='trade' and r['history_complete']=='True'} for q in range(90,99)])
  features[cid]=[r for r in rows if r['market_date'] in common]
  for q in range(90,99):assert len([r for r in features[cid] if int(r['threshold_cents'])==q])==len(common)
  coverage.append(dict(city=c['city'],city_id=cid,common_days=len(common),archived_days=c['archived_days'],start=c['market_date_start'],end=c['market_date_end'],timezone=c['timezone']))
 def calc(label,q,floor):
  rows=[r for cid,data in features.items() for r in data if int(r['threshold_cents'])==(conf[cid] if q is None else q) and float(r['history_min_price_cents'])>=floor-1e-9]
  pnl=math.fsum(int(r['final_winner']=='True')/float(r['entry_price'])-1 for r in rows);n=len(rows)
  return dict(rule=label,threshold=q,history_floor=floor,trades=n,losses=sum(r['final_winner']=='False' for r in rows),gross_proxy_usd=pnl,mean_proxy_usd=pnl/n if n else None,stress_cost1pct_usd=pnl-.01*n,stress_cost2pct_usd=pnl-.02*n,stress_cost3pct_usd=pnl-.03*n)
 grid=[calc(f'uniform_{q}_floor{f}',q,f) for q in range(90,99) for f in [55,60,65,70,75,80,85]];base=calc('current_city_thresholds_floor65',None,65);grid.sort(key=lambda r:-r['gross_proxy_usd'])
 with (OUT/'grid.csv').open('w') as f:w=csv.DictWriter(f,fieldnames=list(grid[0]));w.writeheader();w.writerows(grid)
 summary=dict(baseline=base,coverage=coverage,grid=grid,method='same per-city full-sample intersection across 90–98c; first-touch only, no rolling wait; cost stress subtracts hypothetical 1/2/3% of $1 notional per trade, not historical fees or executable PnL; descriptive grid, not predictive validation')
 (OUT/'summary.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2)+'\n');(OUT/'input_fingerprints.json').write_text(json.dumps(hashes,indent=2)+'\n')
 lines=['# 当前9城：纯价格参数的收益与成本敏感性','',
  '63组：全城统一入场90–98¢每1¢，前60分钟底线55/60/65/70/75/80/85¢；另保留当前各城不同门槛＋65¢的基准。按全样本累计显示价代理USD排序，不拆训练/样本外。',
  '每城使用所有9个入场门槛均可判断的固定日期交集，共1310个城市日。非原全部自身可观察日期，所以基准300笔/1输与先前338笔/3输不同；不能混为同一份样本。',
  '每笔名义1 USD，毛代理收益=y/p−1。成本压力为每笔额外扣名义投入1%、2%、3%，是假设压力，不是实际费率、卖一、滑点或净成交收益。',
  '沿用1分钟历史价格、300秒陈旧限制、完整小时面板和唯一赢家、实际closedTime截止；首次条件不符跳过整日，无滚动等待。历史缺口保持排除。',
  '', '|方案|笔数|输单|毛代理USD|每笔均值|扣1%|扣2%|扣3%|','|---|---:|---:|---:|---:|---:|---:|---:|']
 for r in [base]+grid[:10]:lines.append(f"|{r['rule']}|{r['trades']}|{r['losses']}|{r['gross_proxy_usd']:.4f}|{r['mean_proxy_usd']:.4f}|{r['stress_cost1pct_usd']:.4f}|{r['stress_cost2pct_usd']:.4f}|{r['stress_cost3pct_usd']:.4f}|")
 lines+=['','规范要求：固定全样本、实际closedTime、唯一赢家、缺口显式排除。当前实现复用已验证原始窗口特征，核对各门槛日期交集一致，保存输入SHA256；完整网格与日期时区覆盖见summary.json。',
  '尚未完成天气观测联动、真实盘口成交、实时数据到达时延、完整生产状态机和前端注册；本专项不是标准checkpoint城市回测交付，也不选定生产最优参数。',
  '复现：python3 scripts/scan_selected9_profit_objective.py。无应用变更，不运行前端测试。']
 (OUT/'REPORT.md').write_text('\n'.join(lines)+'\n')
 assert len(grid)==63 and len(coverage)==9
 (OUT/'validation.json').write_text(json.dumps(dict(passed=True,grid_size=63,per_threshold_date_sets_checked=True,common_city_days=sum(r['common_days'] for r in coverage),raw_history_replayed=False,features_reused_from_prior_validated_studies=True),indent=2)+'\n')
 print('63 rules generated on',sum(r['common_days'] for r in coverage),'fixed city-days')
if __name__=='__main__':main()
