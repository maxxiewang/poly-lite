#!/usr/bin/env python3
"""Offline Qingdao first-observed high-price entries and fixed-price exits."""
from __future__ import annotations

import gzip
import hashlib
import json
import math
from collections import Counter

from audit_weather_price_tail_exit import ROOT, audit_day, write_csv
from generate_polymarket_weather_city_starts import market_date_from_slug

OUT = ROOT / 'output/weather/qingdao_tail_exit_92_96'
ENTRIES = tuple(range(92, 97))
STOPS = (None, 50, 55, 60)


def rule_id(entry, stop):
    return f'{entry}_' + ('hold' if stop is None else f'stop_{stop}')


def trade_row(audit, candidate, threshold, stop):
    row = dict(market_date=audit['market_date'], rule_id=rule_id(threshold, stop),
               threshold_cents=threshold, stop_cents=stop, status='excluded', reason=None,
               stake_proxy_pnl_usd=None, hold_proxy_pnl_usd=None, delta_vs_hold_usd=None,
               exit_kind=None, exit_local=None, exit_price=None)
    if audit['exclusion']:
        row['reason'] = audit['exclusion']
        return row
    if audit['start_after_target_day']:
        row['reason'] = 'event_start_after_target_day'
        return row
    if not candidate or candidate['status'] != 'entry_candidate':
        row['reason'] = candidate['status'] if candidate else 'no_observed_threshold'
        return row
    row.update({k: candidate[k] for k in ('entry_local', 'entry_ts', 'entry_price', 'bucket', 'token',
                                         'final_winner', 'first_touch_panel_fresh', 'pre_entry_panel_gap_seconds',
                                         'initial_panel_delay_seconds', 'opening_grace_entry_eligible')})
    if not candidate['first_touch_panel_fresh']:
        row['reason'] = 'incomplete_or_stale_first_entry_panel'
        return row
    entry = candidate['entry_price']
    hold = int(candidate['final_winner']) / entry - 1
    row['hold_proxy_pnl_usd'] = hold
    if stop is not None:
        row['monitor_gap_seconds'] = candidate[f'stop_{stop}_monitor_gap_seconds']
        row['stop_observed'] = candidate[f'stop_{stop}_observed']
        if not candidate[f'stop_{stop}_path_eligible']:
            row['reason'] = 'held_token_monitoring_gap'
            return row
    stopped = stop is not None and candidate[f'stop_{stop}_observed']
    exit_price = candidate[f'stop_{stop}_observed_price'] if stopped else int(candidate['final_winner'])
    pnl = exit_price / entry - 1
    row.update(status='trade', reason=None, exit_kind='stop' if stopped else 'settlement', exit_price=exit_price,
               exit_local=candidate[f'stop_{stop}_local'] if stopped else audit['closed_local'],
               stake_proxy_pnl_usd=pnl, delta_vs_hold_usd=pnl - hold,
               stopped_final_winner=stopped and candidate['final_winner'],
               stopped_final_loser=stopped and not candidate['final_winner'])
    return row


def aggregate(rows, threshold, stop):
    pnl = math.fsum(r['stake_proxy_pnl_usd'] for r in rows)
    running = peak = drawdown = 0.0
    for r in sorted(rows, key=lambda r: r['market_date']):
        running += r['stake_proxy_pnl_usd']
        peak = max(peak, running)
        drawdown = max(drawdown, peak - running)
    n = len(rows)
    return dict(rule_id=rule_id(threshold, stop), threshold_cents=threshold, stop_cents=stop,
                trades=n, total_stake_proxy_pnl_usd=pnl, mean_stake_proxy_pnl_usd=pnl / n if n else None,
                positive_pnl_trades=sum(r['stake_proxy_pnl_usd'] > 0 for r in rows),
                negative_pnl_trades=sum(r['stake_proxy_pnl_usd'] < 0 for r in rows),
                mean_entry_price_cents=100 * math.fsum(r['entry_price'] for r in rows) / n if n else None,
                exact_threshold_observations=sum(abs(100 * r['entry_price'] - threshold) < 1e-9 for r in rows),
                stop_count=sum(r['exit_kind'] == 'stop' for r in rows),
                stopped_final_winners=sum(r['stopped_final_winner'] for r in rows),
                stopped_final_losers=sum(r['stopped_final_loser'] for r in rows),
                saved_losing_stake_proxy_usd=math.fsum(r['delta_vs_hold_usd'] for r in rows if r['stopped_final_loser']),
                sacrificed_winning_stake_proxy_usd=-math.fsum(r['delta_vs_hold_usd'] for r in rows if r['stopped_final_winner']),
                delta_vs_hold_usd=math.fsum(r['delta_vs_hold_usd'] for r in rows),
                max_cumulative_proxy_drawdown_usd=drawdown)


def write_report(summary, rows):
    grid = summary['grid']
    lookup = {(r['threshold_cents'], r['stop_cents']): r for r in grid}
    best = summary['selected_rule']
    common = set(summary['common_dates'])
    n = summary['common_days']
    fmt = lambda x: f'{x:+.4f}'
    lines = ['# 青岛：92–96¢入场与50/55/60¢止损回放', '',
             '## 结论', '',
             f"在固定的{n}个共同可比市场日上，20条规则中累计显示价代理收益最高的是 **{best['threshold_cents']}¢触发、持有至结算**：固定每笔1 USD，累计 **{fmt(best['total_stake_proxy_pnl_usd'])} USD**，每笔 **{fmt(best['mean_stake_proxy_pnl_usd'])} USD**。这只是历史描述，不是长期正期望、可成交收益或未来盈利验证。", '',
             '### 累计代理美元：所有格子使用同一组日期', '',
             '| 入场门槛 | 持有到结算 | ≤50¢退出 | ≤55¢退出 | ≤60¢退出 |',
             '|---:|---:|---:|---:|---:|']
    for q in ENTRIES:
        lines.append('| ' + ' | '.join([str(q)] + [fmt(lookup[q, stop]['total_stake_proxy_pnl_usd']) for stop in STOPS]) + ' |')
    lines += ['', '止损降低部分配置的累计代理收益曲线回撤，但本次各入场门槛下，三种止损的累计代理收益都低于同门槛持有到结算。55¢并非本样本的最优退出门槛。', '',
              '## 规范要求与实际回放规则', '',
              '- 用户指定从市场开盘开始，包含目标日前价格，扫描至实际closedTime之前；不使用endDate或当地17:00截断。只用价格和最终结算，不使用天气预测、METAR或NWP。',
              '- 五个入场门槛92/93/94/95/96¢，四种退出：持有到期、≤50/55/60¢退出。每条规则每天最多买一次，不换仓、不加仓、不重入。每个门槛独立选择首次达到门槛的档位，可能选择不同档位；不是先锁定92¢档位再等它到95¢。',
              '- 保留“归档首次观测”定义及开盘左截断：即使更早价格存在缺口，也不冒称真实首次触价。首次触发时面板必须完整，所有档价格不陈旧超过300秒；若不合格就排除当日，不事后等到更好的面板重新挑入场。',
              '- 按首次实际观测价p入场，不补成门槛价。首次就是100¢不买；多个档同时首次达到门槛视为歧义。不把缺失或未观察到门槛的日期记成零收益。',
              '- 止损按该持仓档位后续首次观测到q≤退出阈值的价格退出；跳到0.5¢就按0.5¢的显示价代理，不能假设在50¢成交。若入场至退出间有超过300秒的陈旧区间，则该规则当天不可判定；没观测到止损时也要核对持仓档位至实际停盘的覆盖。止损退出后无需再要求价格覆盖。',
              '- 固定每笔名义投入1 USD：持有到期y/p−1，止损q/p−1；资金不复投、不复利。未计费用与滑点，p/q不是best ask/bid、深度或VWAP。结算时刻记为closedTime是记账代理，不表示当时已经到账。',
              '- 所有参数均在同一个完整的可比日期集合做描述性排序，不拆训练/样本外，不作为预测验证。只展示选中单一配置的逐日回放文件，各配置收益不叠加为同一策略。', '',
              '## 数据覆盖、样本排除与偏差', '',
              f"原始范围为{summary['market_date_range']['start']}至{summary['market_date_range']['end']}，IANA时区Asia/Shanghai，{summary['archived_days']}个城市市场日、{summary['price_points']:,}个原始价格点，请求粒度1分钟。逐文件SHA256与原事件发现清单核对。", '',
              f"20条规则共同可判定{n}日，另外{summary['excluded_from_common']}日不参与主表：停盘时间无效1日、开盘日期晚于目标日1日、未观测到门槛1日、首次入场面板缺失/陈旧22日、至少一条止损监控路径有缺口25日。缺口日期未计零收益。逐日原因在excluded_dates.csv。", '',
              '主表不是此前151个面板新鲜候选的原样累加：为配对比较，进一步统一排除了退出无法判定的日期。共同日期的选择依赖离线数据可观察性，可能造成样本偏差；实盘不能事先知道未来哪天会缺数据。', '',
              f"主表保留开盘初期的缺口。若再要求开盘后300秒内完成初始化、初始化后至入场也无陈旧区间，共同日期仅剩{len(summary['opening_grace_common_dates'])}日；它们是敏感性审计，不另据此挑一套最优参数。严格从开盘零缺口的样本仍为0。", '',
              '### 入场机会的含义', '',
              '| 门槛¢ | 共同样本观测信号 | 恰好门槛价的观测 | 首次显示价平均¢ |',
              '|---:|---:|---:|---:|']
    for q in ENTRIES:
        r = lookup[q, None]
        lines.append(f"| {q} | {n} | {r['exact_threshold_observations']} | {r['mean_entry_price_cents']:.4f} |")
    lines += ['', f'{n}次信号是显示价到达门槛的观测，不是限价单成交次数；其余观测已经跳过门槛，不能声称都能按92¢或95¢买到。真实入场机会还需要历史卖盘与深度。', '',
              '## 20条规则按累计代理美元排序', '',
              '| 排名 | 入场¢ | 退出 | 笔数 | 累计代理USD | 每笔平均USD | 退出次数 | 其中最终赢/输 | 累计曲线最大回撤USD |',
              '|---:|---:|---|---:|---:|---:|---:|---|---:|']
    for i, r in enumerate(grid, 1):
        label = '持有至结算' if r['stop_cents'] is None else f"≤{r['stop_cents']}¢"
        lines.append(f"| {i} | {r['threshold_cents']} | {label} | {r['trades']} | {fmt(r['total_stake_proxy_pnl_usd'])} | {fmt(r['mean_stake_proxy_pnl_usd'])} | {r['stop_count']} | {r['stopped_final_winners']}/{r['stopped_final_losers']} | {r['max_cumulative_proxy_drawdown_usd']:.4f} |")
    lines += ['', '回撤是按市场日期排列、每笔固定1 USD后的累计代理收益曲线峰谷差，不是某个真实账户的百分比回撤。选参按累计美元代理收益，不按回撤另选最优。', '',
              '### 95¢入场：止损救输单与砍赢单', '',
              '| 退出 | 止损次数 | 最终赢/输 | 挽回输单代理USD | 牺牲赢家代理USD | 比持有少赚USD | 最大累计回撤USD |',
              '|---|---:|---|---:|---:|---:|---:|']
    for stop in (50, 55, 60):
        r = lookup[95, stop]
        lines.append(f"| ≤{stop}¢ | {r['stop_count']} | {r['stopped_final_winners']}/{r['stopped_final_losers']} | {r['saved_losing_stake_proxy_usd']:.4f} | {r['sacrificed_winning_stake_proxy_usd']:.4f} | {-r['delta_vs_hold_usd']:.4f} | {r['max_cumulative_proxy_drawdown_usd']:.4f} |")
    lines += ['', '## 选定单一配置的逐日回放', '',
              f"选定{best['rule_id']}。selected_daily.csv覆盖全部{summary['archived_days']}日，仅这一套配置；入场/退出各自记录时间、价格、档位、结算值与代理收益。另有列明确标记是否属于主表共同样本。", '',
              f"该配置自身可判定{summary['selected_own_observable_days']}日、累计代理{fmt(summary['selected_own_observable_total_proxy_usd'])} USD；这里额外纳入的是该持有规则不需要止损报价监控的日期。此数仅补充单一配置完整回放，不与其他规则不同样本的收益比较，也不替代主表{n}日排名。", '',
              '## 尚未完成', '',
              '没有历史订单簿、可成交价、深度、费用/滑点，无法验证限价挂单是否成交或止损能否按显示价卖出。已有开盘与中途缺口未修复，不能宣称覆盖全部日期的真实首次触价。全部结果是全样本描述性代理值，不证明长期正期望。', '',
              '本次是用户指定的92–96¢与止损离线实验，不是标准60–85¢、当地10:00–17:00网格；未改动原标准回测注册，不将本报告冒充closed_time_full_archive.summary.json。没有新增前端接入、部署或实盘交易，不能称为新的前端端到端城市回测交付。', '',
              '## 复现与验证', '',
              '`python3 scripts/backtest_weather_tail_exit.py`；`python3 scripts/validate_weather_tail_exit.py`；`python3 -m unittest discover -s scripts -p "test_weather_tail_exit.py"`。', '',
              '验证包括全部源文件指纹、原始序列首次入场/止损、实际closedTime、逐笔1 USD公式、相同日期交集、20条规则累计及均值、止损配对差额、选定配置逐日记录。未运行前端和全仓测试：未修改应用代码。', '',
              '[完整参数与摘要](summary.json) · [20规则数值](grid.csv) · [单一选中配置逐日回放](selected_daily.csv) · [止损事件明细](stop_events.csv) · [排除日期](excluded_dates.csv) · [逐日数据审计](daily_audit.csv) · [独立验证](validation.json)', '']
    (OUT / 'REPORT.md').write_text('\n'.join(lines))


def main():
    source = json.loads((ROOT / 'output/weather/first_observed_price_bands_47_cities/cities/49.json').read_text())
    events = json.loads((ROOT / 'output/weather/consensus_95_10_19/qingdao/events.json').read_text())['events']
    expected = {market_date_from_slug(e).isoformat() for e in events}
    assert expected == {a['market_date'] for a in source['audit']}
    daily, rows = [], []
    for index, item in enumerate(source['audit'], 1):
        raw = (ROOT / item['source']).read_bytes()
        assert hashlib.sha256(raw).hexdigest() == item['sha256']
        payload = json.loads(gzip.decompress(raw))
        assert market_date_from_slug(payload['event']).isoformat() == item['market_date']
        audit, candidates = audit_day(payload, item['market_date'], stops=(50, 55, 60))
        audit.update(source=item['source'], sha256=item['sha256'])
        daily.append(audit)
        by_q = {r['threshold_cents']: r for r in candidates}
        rows.extend(trade_row(audit, by_q.get(q), q, stop) for q in ENTRIES for stop in STOPS)
        if index % 40 == 0:
            print(f'replayed {index}/{len(source["audit"])}', flush=True)
    assert len(rows) == len(daily) * 20
    populations = [{r['market_date'] for r in rows if r['rule_id'] == rule_id(q, stop) and r['status'] == 'trade'}
                   for q in ENTRIES for stop in STOPS]
    common = set.intersection(*populations)
    if not common:
        raise ValueError('No common observable dates: do not rank disjoint samples')
    for row in rows:
        row['in_fixed_common_cohort'] = row['market_date'] in common
    grid = [aggregate([r for r in rows if r['rule_id'] == rule_id(q, stop) and r['market_date'] in common], q, stop)
            for q in ENTRIES for stop in STOPS]
    grid.sort(key=lambda g: (-g['total_stake_proxy_pnl_usd'], g['stop_cents'] is not None,
                             g['threshold_cents'], g['stop_cents'] or 0))
    best = grid[0]
    selected = [r for r in rows if r['rule_id'] == best['rule_id']]
    strict_grace = sorted({r['market_date'] for r in rows if r['market_date'] in common}
                          - {r['market_date'] for r in rows if r['market_date'] in common and not r['opening_grace_entry_eligible']})
    exclusions = []
    for day in sorted(expected - common):
        reasons = Counter(r['reason'] for r in rows if r['market_date'] == day and r['status'] != 'trade')
        exclusions.append(dict(market_date=day, reasons=json.dumps(dict(reasons), ensure_ascii=False)))
    summary = dict(city=source['city'], market_date_range=source['market_date_range'],
                   parameters=dict(entry_threshold_cents=ENTRIES, stop_cents=STOPS, max_staleness_seconds=300,
                                   fidelity_minutes=1, stake_usd=1, start='event startDate/creationDate',
                                   stop='actual closedTime exclusive', entry='first archived >= threshold, below 1',
                                   opening_gaps='explicitly retained as first-observed, not first-real-touch proof',
                                   ranking='fixed common dates, cumulative USD display-price proxy', weather_inputs=False,
                                   max_trades_per_day_per_rule=1, reentry=False, fees_slippage_included=False),
                   archived_days=len(daily), price_points=sum(a['source_price_points'] for a in daily),
                   common_days=len(common), common_dates=sorted(common), excluded_from_common=len(exclusions),
                   opening_grace_common_dates=strict_grace,
                   grid=grid, selected_rule=best,
                   selected_own_observable_days=sum(r['status'] == 'trade' for r in selected),
                   selected_own_observable_total_proxy_usd=math.fsum(r['stake_proxy_pnl_usd'] for r in selected if r['status'] == 'trade'),
                   rule_exclusions={rule_id(q, stop): dict(Counter(r['reason'] for r in rows
                                    if r['rule_id'] == rule_id(q, stop) and r['status'] != 'trade')) for q in ENTRIES for stop in STOPS})
    OUT.mkdir(parents=True, exist_ok=True)
    write_csv(OUT / 'candidate_daily.csv', rows)
    write_csv(OUT / 'grid.csv', grid)
    write_csv(OUT / 'daily_audit.csv', daily)
    write_csv(OUT / 'excluded_dates.csv', exclusions)
    write_csv(OUT / 'selected_daily.csv', selected)
    write_csv(OUT / 'stop_events.csv', [r for r in rows if r['market_date'] in common and r['exit_kind'] == 'stop'])
    (OUT / 'summary.json').write_text(json.dumps(summary, ensure_ascii=False, indent=2) + '\n')
    write_report(summary, rows)
    print(json.dumps({k: summary[k] for k in ('common_days', 'excluded_from_common', 'opening_grace_common_dates', 'selected_rule')}, ensure_ascii=False, indent=2))
    for g in grid:
        print(g['rule_id'], round(g['total_stake_proxy_pnl_usd'], 6), g['stop_count'], g['delta_vs_hold_usd'])


if __name__ == '__main__':
    main()
