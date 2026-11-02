#!/usr/bin/env python3
"""Add a 40c stop to the existing Qingdao 92c entry comparison, preserving it."""
import gzip
import hashlib
import json
import math
from collections import Counter

from audit_weather_price_tail_exit import ROOT, audit_day, write_csv
from backtest_weather_tail_exit import aggregate, trade_row, rule_id
from generate_polymarket_weather_city_starts import market_date_from_slug

OUT = ROOT / 'output/weather/qingdao_92_entry_40c_stop'
STOPS = (None, 40, 50, 55, 60)


def write_report(summary, rows):
    grid = summary['grid']
    matched40 = next(r for r in grid if r['stop_cents'] == 40)
    observed = [r for r in rows if r['stop_cents'] == 40 and r.get('stop_observed')]
    valid40 = [r for r in rows if r['stop_cents'] == 40 and r['status'] == 'trade']
    unknown40 = summary['fresh_entry_candidates'] - len(valid40)
    n = summary['common_days']
    lines = ['# 青岛：92¢首次入场，新增40¢止损', '',
        '## 当前结果', '',
        f"面板新鲜且无日期异常的92¢首次观测入场候选共{summary['fresh_entry_candidates']}次。40¢规则自身退出路径可判定{len(valid40)}次，其中{len(observed)}次观测到≤40¢，最终仍获胜{summary['observed_40_final_winners']}次、最终落败{len(observed)-summary['observed_40_final_winners']}次。另{unknown40}次监控有缺口，不能算作没有触发。", '',
        f"上一轮共同可比日为{summary['previous_common_days']}日，新增40¢规则后必须再排除{len(summary['dropped_previous_dates'])}日：{', '.join(summary['dropped_previous_dates'])}。它们在40¢退出之前或未见40¢至停盘之间有报价缺口，不证明40¢规则成功躲过了误止损。主表统一在剩余{n}日比较。", '',
        f"在这{n}日上，40¢退出触发{matched40['stop_count']}次，其中{matched40['stopped_final_winners']}次最终赢、{matched40['stopped_final_losers']}次最终输。它在已测试固定止损中累计代理收益最高，但仍低于持有到结算；其最大累计代理回撤也未优于持有。", '',
        '## 共同日期上的累计代理收益与回撤', '',
        '| 退出规则 | 入场笔数 | 累计代理USD | 每笔平均USD | 止损次数 | 其中最终赢/输 | 最大累计代理回撤USD |',
        '|---|---:|---:|---:|---:|---|---:|']
    for g in grid:
        label = '持有到结算' if g['stop_cents'] is None else f"≤{g['stop_cents']}¢"
        lines.append(f"| {label} | {n} | {g['total_stake_proxy_pnl_usd']:+.4f} | {g['mean_stake_proxy_pnl_usd']:+.4f} | {g['stop_count']} | {g['stopped_final_winners']}/{g['stopped_final_losers']} | {g['max_cumulative_proxy_drawdown_usd']:.4f} |")
    lines += ['',
        f"主表40¢退出挽回最终输单的代理金额为{matched40['saved_losing_stake_proxy_usd']:.4f} USD，但提前退出最终赢单牺牲{matched40['sacrificed_winning_stake_proxy_usd']:.4f} USD，相比持有少{(-matched40['delta_vs_hold_usd']):.4f} USD。", '',
        '所有格子按固定每笔1 USD、实际首次观测入场价和退出价计算，未扣费用与滑点。回撤是按市场日期排序的累计代理收益曲线峰谷差，不是实际账户百分比回撤。不可把此表与上一轮126日金额直接相减；日期基数不同。', '',
        '## 全部9次40¢观测日期', '',
        '下表覆盖所有面板新鲜入场候选中已观测到的40¢事件。只有标为“是”的事件进入主表；其余也保留，避免漏报。', '',
        '| 市场日期 | 档位 | 首次入场价¢ | 首次≤40¢当地时间 | 实际观测价¢ | 最终结算 | 属于主表共同日期 |',
        '|---|---|---:|---|---:|---|---|']
    for r in observed:
        lines.append(f"| {r['market_date']} | {r['bucket']} | {r['entry_price']*100:g} | {r['exit_local']} | {r['exit_price']*100:g} | {'赢' if r['final_winner'] else '输'} | {'是' if r['in_fixed_common_cohort'] else '否'} |")
    lines += ['', '跌破40¢仍可能最终获胜，不能仅凭跌价断言一定升温或必然落败。所有9次首次低价观测均跳到了40¢以下，不能假设按40¢退出。例如价格已经跳到13.5¢或0.5¢，必须按该观测价计算显示价退出代理，而不能补造中间成交。', '',
        '## 规范要求、数据覆盖与剩余缺口', '',
        f"范围为{summary['market_date_range']['start']}至{summary['market_date_range']['end']}，青岛IANA时区Asia/Shanghai；{summary['archived_days']}个市场日、{summary['price_points']:,}个返回价格点，请求粒度1分钟。源日期集合与176份SHA256逐文件核对。", '',
        '- 沿用用户指定从市场开盘起、包含目标日前价格，至实际closedTime之前监控；不按endDate或17:00截止。每条规则每天最多一次，独立固定1 USD名义投入，不补仓、不复利、不重入。仅用历史显示价及最终唯一赢家，不使用天气、METAR、NWP。',
        '- 入场为归档首次≥92¢且<100¢的观测，面板必须完整且各档不陈旧超过300秒；开盘早期左截断仍保留并标注，不能证明真实首次触价。首次面板不合格直接剔除，不等后来更合适面板重挑。',
        '- 对持仓档位首次≤退出阈值的实际观测价q退出。入场至退出若有超过300秒的陈旧区间，结果不可判定；没见止损时仍需覆盖至停盘。持有结算代理为y/p−1，止损代理为q/p−1。',
        '- 新主表固定使用“上一轮共同日期∩新增五种退出均可判定日期”。其余日期在excluded_dates.csv标记，不记为零收益，也不把每条规则不同样本混合排名。样本可观察性依赖离线数据，仍可能有筛选偏差；没有训练/样本外拆分或预测验证。',
        '- 原20条规则研究及126日结果文件不覆盖。此次只针对92¢入场增加40¢对照，不扩展成其他入场门槛的40¢参数搜索。', '',
        f"新研究按累计美元代理收益选定的单一配置仍为{summary['selected_rule']['rule_id']}。selected_daily.csv只记录该配置全部176日的逐日状态、入场/退出及共同样本标记。该配置自身可判定{summary['selected_own_observable_days']}日、累计代理{summary['selected_own_observable_total_proxy_usd']:+.4f} USD；此补充口径不用于与其他退出不同样本比较。", '',
        '没有历史买卖盘、深度、可成交量、费用/滑点，无法证明真实挂单入场或止损卖出。历史显示价p不是best ask/bid或VWAP，不能把本结果当成可成交收益、升温概率或未来正期望。未新增前端注册、部署或实盘交易；此实验不是标准60–85¢网格，不冒充标准城市回测端到端交付。', '',
        '## 复现与验证', '',
        '`python3 scripts/backtest_qingdao_40c_exit.py`', '',
        '`python3 scripts/validate_weather_tail_exit.py --output output/weather/qingdao_92_entry_40c_stop`', '',
        '相关离线测试覆盖40¢等号边界、低于门槛的跳价、先跌60后等待40期间缺口，以及原有单次入场、实际停盘、固定1 USD收益。独立验证由原始归档重算首次入场、首次止损、监控缺口、共同日期、累计/平均美元收益和回撤。未运行前端/全仓测试：未修改应用代码。', '',
        '[完整摘要](summary.json) · [比较网格](grid.csv) · [全部40¢事件](observed_40_events.csv) · [逐规则逐日记录](candidate_daily.csv) · [选定单一配置逐日记录](selected_daily.csv) · [排除日期](excluded_dates.csv) · [独立验证](validation.json)', '']
    (OUT/'REPORT.md').write_text('\n'.join(lines))


def main():
    source = json.loads((ROOT / 'output/weather/first_observed_price_bands_47_cities/cities/49.json').read_text())
    baseline = json.loads((ROOT / 'output/weather/qingdao_tail_exit_92_96/summary.json').read_text())
    manifest = json.loads((ROOT / 'output/weather/consensus_95_10_19/qingdao/events.json').read_text())
    assert {market_date_from_slug(e).isoformat() for e in manifest['events']} == {a['market_date'] for a in source['audit']}
    daily, rows = [], []
    for item in source['audit']:
        raw = (ROOT / item['source']).read_bytes()
        assert hashlib.sha256(raw).hexdigest() == item['sha256']
        payload = json.loads(gzip.decompress(raw))
        assert market_date_from_slug(payload['event']).isoformat() == item['market_date']
        audit, candidates = audit_day(payload, item['market_date'], stops=(40, 50, 55, 60))
        audit.update(source=item['source'], sha256=item['sha256'])
        daily.append(audit)
        candidate = next((r for r in candidates if r['threshold_cents'] == 92), None)
        rows.extend(trade_row(audit, candidate, 92, stop) for stop in STOPS)
    populations = [{r['market_date'] for r in rows if r['stop_cents'] == stop and r['status'] == 'trade'} for stop in STOPS]
    all_common = set.intersection(*populations)
    old_common = set(baseline['common_dates'])
    common = all_common & old_common
    assert common
    for row in rows:
        row['in_previous_common_cohort'] = row['market_date'] in old_common
        row['in_fixed_common_cohort'] = row['market_date'] in common
    grid = [aggregate([r for r in rows if r['stop_cents'] == stop and r['market_date'] in common], 92, stop) for stop in STOPS]
    grid.sort(key=lambda r: (-r['total_stake_proxy_pnl_usd'], r['stop_cents'] is not None, r['stop_cents'] or 0))
    best = grid[0]
    selected = [r for r in rows if r['rule_id'] == best['rule_id']]
    stop40 = [r for r in rows if r['stop_cents'] == 40]
    observed40 = [r for r in stop40 if r.get('stop_observed')]
    excluded = [dict(market_date=day, reasons=json.dumps(dict(Counter(r['reason'] for r in rows
                if r['market_date'] == day and r['status'] != 'trade')), ensure_ascii=False),
                in_previous_common_cohort=day in old_common)
                for day in sorted({a['market_date'] for a in daily} - common)]
    summary = dict(city=source['city'], market_date_range=source['market_date_range'],
        parameters=dict(entry_threshold_cents=[92], stop_cents=list(STOPS), stake_usd=1, fidelity_minutes=1,
                        max_staleness_seconds=300, start='event startDate/creationDate', stop='actual closedTime exclusive',
                        entry='first archived >=92c below 100c; complete fresh panel; opening gaps retained',
                        ranking='fixed dates: previous 126-day cohort intersect all five valid policies',
                        weather_inputs=False, max_trades_per_day_per_rule=1, reentry=False, fees_slippage_included=False),
        archived_days=len(daily), price_points=sum(a['source_price_points'] for a in daily),
        common_days=len(common), common_dates=sorted(common), previous_common_days=len(old_common),
        dropped_previous_dates=sorted(old_common-common), all_policies_own_common_dates=sorted(all_common),
        excluded_from_common=len(excluded), grid=grid, selected_rule=best,
        selected_own_observable_days=sum(r['status']=='trade' for r in selected),
        selected_own_observable_total_proxy_usd=math.fsum(r['stake_proxy_pnl_usd'] for r in selected if r['status']=='trade'),
        fresh_entry_candidates=sum(r['status']=='trade' for r in rows if r['stop_cents'] is None),
        own_40_observable_days=sum(r['status']=='trade' for r in stop40),
        observed_40_events=len(observed40), observed_40_final_winners=sum(r['final_winner'] for r in observed40),
        observed_40_monitoring_gap_events=sum(r['status']!='trade' for r in observed40))
    OUT.mkdir(parents=True, exist_ok=True)
    write_csv(OUT/'candidate_daily.csv', rows)
    write_csv(OUT/'daily_audit.csv', daily)
    write_csv(OUT/'grid.csv', grid)
    write_csv(OUT/'selected_daily.csv', selected)
    write_csv(OUT/'excluded_dates.csv', excluded)
    write_csv(OUT/'observed_40_events.csv', observed40)
    write_csv(OUT/'stop_events.csv', [r for r in rows if r['market_date'] in common and r['exit_kind']=='stop'])
    (OUT/'summary.json').write_text(json.dumps(summary, ensure_ascii=False, indent=2)+'\n')
    write_report(summary, rows)
    print(json.dumps({k:v for k,v in summary.items() if k not in ('grid','common_dates','all_policies_own_common_dates','parameters')}, ensure_ascii=False, indent=2))
    for row in grid:
        print(row['rule_id'], row['trades'], row['stop_count'], row['stopped_final_winners'], row['stopped_final_losers'], row['total_stake_proxy_pnl_usd'])


if __name__ == '__main__':
    main()
