#!/usr/bin/env python3
"""Historical zero-loss entry candidates, not a future no-loss guarantee."""
import csv
import hashlib
import json
import math

from audit_weather_price_tail_exit import ROOT,write_csv

SOURCE=ROOT/'output/weather/asia_19_entry_1h_floor45_90_98'
OUT=ROOT/'output/weather/asia_19_zero_loss_entry_design'
FLOORS=(45,55,65)


def read(path):
    with path.open() as f:return list(csv.DictReader(f))


def accepted(row,floor):
    if row['base_status']!='trade' or row['history_complete']!='True':return None
    return float(row['history_min_price_cents'])+1e-9>=floor


def evaluate(rows,common,q,floor):
    own=[r for r in rows if int(r['threshold_cents'])==q]
    paired=[r for r in own if r['market_date'] in common]
    assert len(paired)==len(common) and all(accepted(r,floor) is not None for r in paired)
    buys=[r for r in paired if accepted(r,floor)]
    own_buys=[r for r in own if accepted(r,floor)]
    total=math.fsum(int(r['final_winner']=='True')/float(r['entry_price'])-1 for r in buys)
    losses=sum(r['final_winner']=='False' for r in buys);own_losses=sum(r['final_winner']=='False' for r in own_buys)
    return dict(threshold_cents=q,history_floor_cents=floor,common_days=len(common),trades=len(buys),
        skipped=len(common)-len(buys),losses=losses,total_stake_proxy_pnl_usd=total,
        mean_trade_proxy_usd=total/len(buys) if buys else None,
        own_observable_days=sum(accepted(r,floor) is not None for r in own),own_trades=len(own_buys),own_losses=own_losses,
        original_floor45_trades=sum(r['status']=='buy_hold' for r in paired),
        removed_winners=sum(r['status']=='buy_hold' and not accepted(r,floor) and r['final_winner']=='True' for r in paired),
        removed_losers=sum(r['status']=='buy_hold' and not accepted(r,floor) and r['final_winner']=='False' for r in paired),
        historical_zero_loss_candidate=len(buys)>0 and losses==0 and own_losses==0)


def choose(grid,floors):
    eligible=[r for r in grid if r['history_floor_cents'] in floors and r['historical_zero_loss_candidate']]
    return min(eligible,key=lambda r:(-r['total_stake_proxy_pnl_usd'],-r['trades'],r['threshold_cents'],r['history_floor_cents'])) if eligible else None


def main():
    parent=json.loads((SOURCE/'summary.json').read_text());v=json.loads((SOURCE/'validation.json').read_text())
    assert parent['city_count']==v['cities']==19 and v['passed']
    OUT.mkdir(parents=True,exist_ok=True)
    cities=[];all_grid=[];selected_daily=[];fixed45=[]
    for source in parent['cities']:
        city=source['city'];ident=city['id'];path=SOURCE/'cities'/str(ident)/'entry_decisions.csv';rows=read(path)
        common=set(source['common_dates']);grid=[]
        for q in range(90,99):
            for floor in FLOORS:
                r=evaluate(rows,common,q,floor)
                if floor==45:
                    old=next(x for x in source['grid'] if x['threshold_cents']==q)
                    assert r['trades']==old['trades'] and r['losses']==old['losses']
                    assert math.isclose(r['total_stake_proxy_pnl_usd'],old['total_stake_proxy_pnl_usd'],abs_tol=1e-10)
                grid.append(r);all_grid.append(dict(city_id=ident,city=city['name_cn'],**r))
        a=choose(grid,(45,));b=choose(grid,FLOORS)
        if a:fixed45.append(dict(city_id=ident,city=city['name_cn'],**a))
        result=dict(city=city,market_date_range=source['market_date_range'],archived_days=source['archived_days'],
            common_days=source['common_days'],common_dates=source['common_dates'],parameters=source['parameters'],
            fixed45_zero_loss_rule=a,expanded_floor_zero_loss_rule=b,
            status='historical_candidate' if b else 'no_candidate_in_tested_grid',
            source_decisions_sha256=hashlib.sha256(path.read_bytes()).hexdigest(),grid=grid)
        out=OUT/'cities'/str(ident);out.mkdir(parents=True,exist_ok=True)
        write_csv(out/'grid.csv',grid)
        if b:
            daily=[]
            for original in rows:
                if int(original['threshold_cents'])!=b['threshold_cents']:continue
                r=dict(original,city_id=ident,city=city['name_cn'],history_floor_cents=b['history_floor_cents'],
                       source_status=original['status'],in_common_cohort=original['market_date'] in common)
                r['rule_id']=f"{b['threshold_cents']}_floor{b['history_floor_cents']}_60m_hold"
                passed=accepted(original,b['history_floor_cents'])
                if passed is None:
                    assert r['status']=='excluded';r['stake_proxy_pnl_usd']=None
                elif passed:
                    assert original['status']=='buy_hold'
                    r.update(status='buy_hold',stake_proxy_pnl_usd=int(r['final_winner']=='True')/float(r['entry_price'])-1)
                else:
                    r.update(status='skip_filter',reason='history_price_below_selected_floor',stake_proxy_pnl_usd=0.0,
                             exit_local=None,exit_price=None,exit_kind=None)
                daily.append(r)
            assert len(daily)==source['archived_days']
            buys=[r for r in daily if r['status']=='buy_hold'];paired=[r for r in buys if r['in_common_cohort']]
            assert paired and all(r['final_winner']=='True' and r['stake_proxy_pnl_usd']>0 for r in buys)
            assert len(paired)==b['trades']
            assert math.isclose(math.fsum(r['stake_proxy_pnl_usd'] for r in paired),b['total_stake_proxy_pnl_usd'],abs_tol=1e-10)
            write_csv(out/'selected_daily.csv',daily);selected_daily.extend(daily)
        (out/'summary.json').write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n');cities.append(result)
    chosen=[dict(city_id=c['city']['id'],city=c['city']['name_cn'],**c['expanded_floor_zero_loss_rule']) for c in cities if c['expanded_floor_zero_loss_rule']]
    chosen.sort(key=lambda r:(-r['total_stake_proxy_pnl_usd'],r['city_id']))
    fixed45.sort(key=lambda r:(-r['total_stake_proxy_pnl_usd'],r['city_id']))
    summary=dict(status='historical_research_design_not_a_future_guarantee',source_city_count=19,
        parameters=dict(entry_threshold_cents=list(range(90,99)),lookback_minutes=60,history_floor_cents=FLOORS,
            rank_filter=None,exit='hold_to_settlement',stake_usd=1,sample_seconds=60,max_staleness_seconds=300,
            loss_count_constraint=0,also_require_zero_losses_in_full_own_observable_replay=True,
            minimum_trades=1,unknown_days='excluded, never counted as zero-loss days'),
        cities=cities,selected_candidates=chosen,fixed45_candidates=fixed45,
        selected_city_count=len(chosen),fixed45_city_count=len(fixed45),
        total_common_trades=sum(r['trades'] for r in chosen),
        total_stake_proxy_pnl_usd=math.fsum(r['total_stake_proxy_pnl_usd'] for r in chosen),
        candidate_rules=len(all_grid),archived_city_days=parent['archived_city_days'],
        common_city_days=parent['common_city_days'],price_points=parent['price_points'],
        source_summary_sha256=hashlib.sha256((SOURCE/'summary.json').read_bytes()).hexdigest(),
        validation=dict(passed=True,original_45c_rules_reconciled=171,derived_candidate_rules=513,
            original_date_cohorts_unchanged=True,selected_common_and_full_observable_losses=0,
            selected_daily_rows=len(selected_daily),production_configuration_changed=False))
    for name,data in [('grid',all_grid),('fixed45_candidates',fixed45),('selected_candidates',chosen),('selected_daily',selected_daily)]:write_csv(OUT/f'{name}.csv',data)
    (OUT/'summary.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2)+'\n')
    (OUT/'validation.json').write_text(json.dumps(summary['validation'],ensure_ascii=False,indent=2)+'\n')
    unavailable=[c['city']['name_cn'] for c in cities if not c['expanded_floor_zero_loss_rule']]
    lines=['# 亚洲19城：历史零输单的入场设计草案', '',
        '**目标为历史已知交易零输单，不能保证未来零输单。** 本文是研究草案，未替换原19城活动研究配置，未修改前端或生产交易配置。', '',
        '## 设计', '',
        '1. 从入场条件筛选，不用低于买入价的止损追求“零亏损”。75/65¢止损在90¢以上买入后触发时仍是亏损，只能限损，而且此前实验有大量误杀。',
        '2. 仍从开盘起扫描归档首次触价，包含目标日前价格，至实际closedTime之前；入场门槛90–98¢，每日每条规则最多一次。',
        '3. 固定回看60分钟，只枚举历史价格底线45/55/65¢，均为全部分钟采样一直≥底线，不增加排名，不使用天气输入。首次条件不符就跳过整日，不在后面重新挑入场；满足后持有结算。',
        '4. 各城在原相同日期集合上，先筛历史输单=0且至少有一笔交易；再要求该配置全部自身可观察日期也无输单。剩余候选只按固定1 USD累计显示价代理美元降序选择，每笔均值同时展示。未知日不当作安全日，不删具体输单日期。',
        '5. 没有合格候选的城市在这套草案中空置，不硬配参数、不用零交易冒充成功。不以结果倒选每天的温度档；结算结果仅用于离线统计和选参，入场时条件只读当时已知的价格历史。', '',
        '## 保持原1小时≥45¢：已有7城历史零输单', '',
        '| 城市 | 入场¢ | 入场笔数 | 输单 | 累计代理USD | 每笔平均USD |',
        '|---|---:|---:|---:|---:|---:|']
    for r in fixed45:lines.append(f"| {r['city']} | {r['threshold_cents']} | {r['trades']} | 0 | {r['total_stake_proxy_pnl_usd']:+.4f} | {r['mean_trade_proxy_usd']:+.4f} |")
    lines += ['', '## 同一小时，底线允许45/55/65¢：10城候选', '',
        '这是扩大参数搜索后筛出的历史零输单结果；城市和门槛也经过同一历史选取，不能表述为已验证的未来胜率或实盘零风险。', '',
        '| 城市 | 过去1小时底线¢ | 入场¢ | 入场笔数 | 输单 | 累计代理USD | 每笔平均USD | 比同门槛45底线少做笔数 | 其中放弃赢家 |',
        '|---|---:|---:|---:|---:|---:|---:|---:|---:|']
    for r in chosen:lines.append(f"| {r['city']} | ≥{r['history_floor_cents']} | {r['threshold_cents']} | {r['trades']} | 0 | {r['total_stake_proxy_pnl_usd']:+.4f} | {r['mean_trade_proxy_usd']:+.4f} | {r['original_floor45_trades']-r['trades']} | {r['removed_winners']} |")
    lines += ['',f"本草案共{len(chosen)}城、{summary['total_common_trades']}笔共同样本交易，历史输单为0。最少的城市仅{min(r['trades'] for r in chosen)}笔，交易数量有限。不同底线及门槛会减少或改变交易机会，不能只盯0这个数字。", '',
        '本次预设网格尚无合格候选的城市：'+'、'.join(unavailable)+'。若要求19城全部参与，这组参数不能满足历史零输单；不得把它说成19城零输单方案。', '',
        '## 规范要求、数据覆盖与当前实现', '',
        f"沿用19城原归档{parent['archived_city_days']:,}城市日、{parent['price_points']:,}个原始返回点，原固定共同日期合计{parent['common_city_days']:,}城市日；各城起止日期、IANA时区及缺口仍见[原19城报告](../asia_19_entry_1h_floor45_90_98/REPORT.md)。没有因加底线再改变日期集合，也没有增加2/3小时回看造成新的缺口排除。", '',
        '源1小时特征已从原始价格更新流独立验证。本次重算513个组合，45¢的171组与原摘要逐项核对；55/65¢是同一时刻历史最低价的更高门槛，接受的日期是同门槛45¢条件的子集。入场面板和每个历史采样点都要求全部互斥档位完整且最长陈旧300秒，实际close与唯一赢家有效。', '',
        '固定每笔1 USD名义投入，显示价代理收益y/p−1，以实际首次观测价p计算，不能补成门槛价。按累计美元代理排序并给每笔平均，不拆训练/样本外，不将搜索包装成预测验证。最终配置每城只保留一个单一门槛和底线，逐日回放在各城selected_daily.csv及总表，不能把相邻门槛的交易叠加。', '',
        '## 尚未完成与限制', '',
        '零输单是同一历史上的筛选结果，可能来自有限样本、城市及参数选择；不能保证未来没有输单。完全不交易可以零亏损，但不构成本草案中的有效候选。实际交易的费用、滑点、卖盘深度和跳价仍可能导致损失。', '',
        '原开盘左截断与未知/陈旧面板等数据缺口未修复，仍不能证明开盘以来真实首次触价，也不能把未知日期理解成没有输单。历史显示价p不是best ask、深度或VWAP。', '',
        '研究草案完成，前端接入未完成：这不是标准closed_time_full_archive.summary.json，未注册标准城市回测网格。未修改应用代码，未运行前端构建/全仓测试；复用原始回放的已验证特征，本轮不重复下载或重跑原始价格归档。', '',
        '## 复现与验证', '',
        '`python3 scripts/design_asia_zero_loss_entries.py`：输入指纹、原171组回归核对、513组派生比较、单一配置全归档回放及零输单约束核对。格式检查使用git diff --check与新增文件检查。', '',
        '[设计摘要与全部城市状态](summary.json) · [10城候选](selected_candidates.csv) · [原45¢的7城候选](fixed45_candidates.csv) · [513组数字](grid.csv) · [每城单一配置逐日回放](selected_daily.csv) · [验证记录](validation.json)', '']
    if (OUT/'uniform65_except_qingdao/REPORT.md').exists():
        lines += ['## 用户后续统一底线的版本', '',
                  '[最新10城草案：青岛保留45¢，其余统一65¢](uniform65_except_qingdao/REPORT.md)。本页原底线组合保留为比较基准；当前草案指向见[current_design.json](current_design.json)。', '']
    if (OUT.parent/'asia_remaining9_1h_floor65_90_98/REPORT.md').exists():
        lines += ['[亚洲区剩余9城：前1小时一直≥65¢的特点与机会](../asia_remaining9_1h_floor65_90_98/REPORT.md)：允许有输单，按累计代理USD选门槛，同时审计共同样本外已知输单，不自动纳入生产。', '']
    (OUT/'REPORT.md').write_text('\n'.join(lines))
    print(json.dumps(dict(fixed45_cities=len(fixed45),expanded_cities=len(chosen),trades=summary['total_common_trades'],
        pnl=summary['total_stake_proxy_pnl_usd'],unavailable=unavailable,validation=summary['validation']),ensure_ascii=False,indent=2))


if __name__=='__main__':main()
