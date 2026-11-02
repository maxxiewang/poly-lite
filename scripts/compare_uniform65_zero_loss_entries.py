#!/usr/bin/env python3
"""Keep the ten draft cities and entry thresholds; unify prior-hour floors."""
import hashlib
import json
import math

from audit_weather_price_tail_exit import ROOT,write_csv
from design_asia_zero_loss_entries import accepted,evaluate,read

PARENT=ROOT/'output/weather/asia_19_zero_loss_entry_design'
SOURCE=ROOT/'output/weather/asia_19_entry_1h_floor45_90_98'
OUT=PARENT/'uniform65_except_qingdao'


def main():
    parent=json.loads((PARENT/'summary.json').read_text())
    OUT.mkdir(parents=True,exist_ok=True)
    comparisons=[];chosen=[];cities=[];daily_all=[]
    for old in parent['selected_candidates']:
        ident=old['city_id'];source=next(c for c in parent['cities'] if c['city']['id']==ident)
        input_path=SOURCE/'cities'/str(ident)/'entry_decisions.csv';rows=read(input_path)
        assert hashlib.sha256(input_path.read_bytes()).hexdigest()==source['source_decisions_sha256']
        q=old['threshold_cents'];floor=45 if ident==49 else 65;common=set(source['common_dates'])
        new=evaluate(rows,common,q,floor)
        assert new==next(r for r in source['grid'] if r['threshold_cents']==q and r['history_floor_cents']==floor)
        assert new['losses']==new['own_losses']==0
        prior={r['market_date'] for r in rows if int(r['threshold_cents'])==q and accepted(r,old['history_floor_cents'])}
        current={r['market_date'] for r in rows if int(r['threshold_cents'])==q and accepted(r,floor)}
        assert current<=prior and new['trades']<=old['trades']
        comparison=dict(city_id=ident,city=old['city'],threshold_cents=q,old_floor_cents=old['history_floor_cents'],
            new_floor_cents=floor,old_trades=old['trades'],new_trades=new['trades'],removed_trades=old['trades']-new['trades'],
            old_losses=old['losses'],new_losses=new['losses'],new_own_losses=new['own_losses'],
            old_total_proxy_usd=old['total_stake_proxy_pnl_usd'],new_total_proxy_usd=new['total_stake_proxy_pnl_usd'],
            delta_proxy_usd=new['total_stake_proxy_pnl_usd']-old['total_stake_proxy_pnl_usd'],
            old_mean_trade_proxy_usd=old['mean_trade_proxy_usd'],new_mean_trade_proxy_usd=new['mean_trade_proxy_usd'])
        comparisons.append(comparison);chosen.append(dict(city_id=ident,city=old['city'],**new))
        daily=[]
        for original in rows:
            if int(original['threshold_cents'])!=q:continue
            r=dict(original,city_id=ident,city=old['city'],history_floor_cents=floor,source_status=original['status'],
                   in_common_cohort=original['market_date'] in common,rule_id=f'{q}_floor{floor}_60m_hold')
            passed=accepted(original,floor)
            if passed is None:
                assert original['status']=='excluded';r['stake_proxy_pnl_usd']=None
            elif passed:
                assert r['final_winner']=='True'
                r.update(status='buy_hold',stake_proxy_pnl_usd=1/float(r['entry_price'])-1)
            else:r.update(status='skip_filter',reason='history_price_below_selected_floor',stake_proxy_pnl_usd=0.0,
                          exit_local=None,exit_price=None,exit_kind=None)
            daily.append(r)
        assert len(daily)==source['archived_days']
        buys=[r for r in daily if r['status']=='buy_hold'];paired=[r for r in buys if r['in_common_cohort']]
        assert len(paired)==new['trades'] and len(buys)==new['own_trades']
        assert math.isclose(math.fsum(r['stake_proxy_pnl_usd'] for r in paired),new['total_stake_proxy_pnl_usd'],abs_tol=1e-10)
        out=OUT/'cities'/str(ident);out.mkdir(parents=True,exist_ok=True);write_csv(out/'selected_daily.csv',daily)
        info=dict(city=source['city'],market_date_range=source['market_date_range'],archived_days=source['archived_days'],
                  common_days=source['common_days'],common_dates=source['common_dates'],selected_rule=new,comparison=comparison)
        (out/'summary.json').write_text(json.dumps(info,ensure_ascii=False,indent=2)+'\n')
        cities.append(info);daily_all.extend(daily)
    before=sum(r['old_trades'] for r in comparisons);after=sum(r['new_trades'] for r in comparisons)
    before_pnl=math.fsum(r['old_total_proxy_usd'] for r in comparisons);after_pnl=math.fsum(r['new_total_proxy_usd'] for r in comparisons)
    summary=dict(status='updated_historical_research_draft_not_a_future_guarantee',city_count=len(chosen),
        change='past-hour floor 65c for all selected cities except Qingdao 45c; entry thresholds and date cohorts frozen',
        parameters=dict(lookback_minutes=60,default_history_floor_cents=65,history_floor_overrides={49:45},
                        exit='hold_to_settlement',stake_usd=1,sample_seconds=60,max_staleness_seconds=300),
        old_trades=before,new_trades=after,removed_trades=before-after,trade_reduction_fraction=(before-after)/before,
        old_total_proxy_usd=before_pnl,new_total_proxy_usd=after_pnl,delta_proxy_usd=after_pnl-before_pnl,
        old_mean_trade_proxy_usd=before_pnl/before,new_mean_trade_proxy_usd=after_pnl/after,
        historical_losses=0,own_observable_losses=0,archived_city_days=sum(c['archived_days'] for c in cities),
        common_city_days=sum(c['common_days'] for c in cities),cities=cities,comparisons=comparisons,selected_candidates=chosen,
        parent_sha256=hashlib.sha256((PARENT/'summary.json').read_bytes()).hexdigest(),
        validation=dict(passed=True,city_count=10,entry_thresholds_frozen=True,cohorts_unchanged=True,
                        accepted_dates_are_subsets=True,selected_daily_rows=len(daily_all),historical_losses=0))
    for name,data in [('comparison',comparisons),('selected_candidates',chosen),('selected_daily',daily_all)]:write_csv(OUT/f'{name}.csv',data)
    (OUT/'summary.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2)+'\n')
    (OUT/'validation.json').write_text(json.dumps(summary['validation'],ensure_ascii=False,indent=2)+'\n')
    lines=['# 10城草案：青岛45¢、其他城市统一65¢的机会变化', '',
        '本次仅调整入场前60分钟的历史价格底线：青岛仍≥45¢，其余9城统一≥65¢。各城入场门槛、城市成员、原共同日期、持有到结算均保持上一版不变，没有重新优化入场门槛。', '',
        f"共同样本入场由{before}笔降至{after}笔，少{before-after}笔（{summary['trade_reduction_fraction']:.1%}）。历史输单仍为0，各配置自身全部可观察日期也仍为0；零输单是历史筛选结果，不保证未来。", '',
        '| 城市 | 入场¢ | 原1小时底线¢ | 新底线¢ | 原笔数 | 新笔数 | 减少 | 原累计代理USD | 新累计代理USD | 新每笔平均USD |',
        '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|']
    for r in comparisons:
        lines.append(f"| {r['city']} | {r['threshold_cents']} | {r['old_floor_cents']} | {r['new_floor_cents']} | {r['old_trades']} | {r['new_trades']} | {r['removed_trades']} | {r['old_total_proxy_usd']:+.4f} | {r['new_total_proxy_usd']:+.4f} | {r['new_mean_trade_proxy_usd']:+.4f} |")
    lines += ['',
        f"每笔固定1 USD，累计显示价代理由{before_pnl:+.4f}降为{after_pnl:+.4f} USD，少{before_pnl-after_pnl:.4f} USD；总体每笔平均由{before_pnl/before:+.4f}变为{after_pnl/after:+.4f} USD。前后历史输单均为0，减少的{before-after}笔全部是最终赢家。平均值变化还受不同城市交易权重变化影响，不证明提高底线提升了未来胜率。", '',
        '降低机会的是成都49→23、广州22→13、新加坡74→51、上海87→74。东京、卡拉奇、釜山、重庆、武汉原来已为65¢，青岛保留45¢，这6城不变。更严格的同一时刻历史底线只会保留原集合的子集，已经逐日期核对。', '',
        '## 规范要求、覆盖与实现', '',
        f"沿用10城{summary['archived_city_days']:,}个归档城市日、{summary['common_city_days']:,}个共同城市日；各城起止日期和IANA时区见[原草案](../REPORT.md)与本目录各城summary.json。原数据缺口和未知日期不改变，未将缺失当作未交易或0收益。", '',
        '回看[入场−60分钟,入场)，每60秒采样，所有档位面板完整且最长陈旧300秒；只读当时已知价格。第一次触发入场门槛时底线不符就跳过整日，不向后重挑，不重入。开盘扫描包含目标日前价格，以实际closedTime截止；唯一赢家结算有效。', '',
        '固定1 USD显示价代理y/p−1，p为实际首次观测价，不是假定按门槛成交，不是历史best ask、深度或VWAP，未计费用/滑点。日期与入场门槛冻结，本次没有再搜索最优参数，没有训练/样本外拆分。每城selected_daily.csv只有一套配置，不能叠加前后结果。', '',
        '## 尚未完成与验证', '',
        '本次研究草案调整完成；未知/陈旧数据、开盘左截断及可成交验证仍未解决。前端接入未完成，本特殊实验不是标准closed_time_full_archive.summary.json。未修改应用或生产配置，未运行前端构建和全仓测试。', '',
        '复用此前已独立验证的1小时历史最低价特征，核对输入SHA256、10组结果与原513网格完全相符、逐日接受集合为子集、唯一选定配置回放及固定1 USD收益。本次未重复原始价格回放；格式检查使用git diff --check。', '',
        '`python3 scripts/compare_uniform65_zero_loss_entries.py`', '',
        '[新研究草案配置](summary.json) · [逐城前后比较](comparison.csv) · [新10城参数](selected_candidates.csv) · [每城单一配置逐日回放](selected_daily.csv) · [验证结果](validation.json)', '']
    (OUT/'REPORT.md').write_text('\n'.join(lines))
    (PARENT/'current_design.json').write_text(json.dumps(dict(variant='uniform65_except_qingdao',
        summary='uniform65_except_qingdao/summary.json',production_configuration_changed=False),ensure_ascii=False,indent=2)+'\n')
    print(json.dumps({k:summary[k] for k in ['old_trades','new_trades','removed_trades','trade_reduction_fraction','old_total_proxy_usd','new_total_proxy_usd','historical_losses']},ensure_ascii=False))


if __name__=='__main__':main()
