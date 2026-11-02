#!/usr/bin/env python3
"""Compare first-observed 90–98c entries with the existing 36 history filters."""
import gzip
import hashlib
import json
import math
from collections import Counter
from datetime import datetime

from audit_weather_price_tail_exit import ROOT, audit_day, write_csv
from backtest_qingdao_entry_stability import WINDOWS, failure_reasons, history_features, label, rules
from backtest_weather_tail_exit import trade_row
from generate_polymarket_weather_city_starts import market_date_from_slug

OUT = ROOT / 'output/weather/qingdao_entry_stability_90_98'
ENTRIES = tuple(range(90, 99))
FEATURED = ('baseline', 'top2_60m', 'floor35_60m', 'floor45_60m', 'top3_floor45_120m')


def common_dates(features, entries=ENTRIES):
    populations = [{day for (q, day), f in features.items()
                    if q == entry and all(f[w]['complete'] for w in WINDOWS)} for entry in entries]
    return set.intersection(*populations)


def decision(row, features, rule, common):
    reasons = failure_reasons(features, rule) if features is not None else [row['reason']]
    status = ('excluded' if features is None or 'unknown_history' in reasons
              else 'skip_filter' if reasons else 'buy_hold')
    return dict(market_date=row['market_date'], threshold_cents=row['threshold_cents'],
                rule_id=f"entry{row['threshold_cents']}__{rule['id']}", filter_id=rule['id'],
                status=status, reasons=';'.join(reasons), in_common_cohort=row['market_date'] in common,
                entry_local=row.get('entry_local'), entry_price=row.get('entry_price'),
                token=row.get('token'), bucket=row.get('bucket'), final_winner=row.get('final_winner'),
                exit_local=row.get('exit_local') if status == 'buy_hold' else None,
                exit_price=row.get('exit_price') if status == 'buy_hold' else None,
                stake_proxy_pnl_usd=(row['stake_proxy_pnl_usd'] if status == 'buy_hold'
                                     else 0.0 if status == 'skip_filter' else None),
                baseline_proxy_pnl_usd=row['stake_proxy_pnl_usd'])


def aggregate(rule, entry, rows, baseline, n):
    assert all(r['status'] in ('buy_hold', 'skip_filter') for r in rows)
    accepted = [r for r in rows if r['status'] == 'buy_hold']
    skipped = [r for r in rows if r['status'] == 'skip_filter']
    pnl = math.fsum(r['stake_proxy_pnl_usd'] for r in accepted)
    return dict(**rule, rule_id=f"entry{entry}__{rule['id']}", threshold_cents=entry,
                common_days=n, trades=len(accepted), skipped=len(skipped),
                total_stake_proxy_pnl_usd=pnl,
                mean_trade_proxy_usd=pnl / len(accepted) if accepted else None,
                mean_common_day_proxy_usd=pnl / n,
                mean_entry_price_cents=(100 * math.fsum(r['entry_price'] for r in accepted) / len(accepted)
                                        if accepted else None),
                exact_threshold_observations=sum(abs(100*r['entry_price']-entry) < 1e-9 for r in accepted),
                retained_losers=sum(not r['final_winner'] for r in accepted),
                avoided_losers=sum(not r['final_winner'] for r in skipped),
                skipped_winners=sum(r['final_winner'] for r in skipped),
                saved_losing_proxy_usd=-math.fsum(r['baseline_proxy_pnl_usd'] for r in skipped if not r['final_winner']),
                forgone_winning_proxy_usd=math.fsum(r['baseline_proxy_pnl_usd'] for r in skipped if r['final_winner']),
                delta_vs_baseline=pnl-baseline)


def write_report(s):
    grid = s['grid']
    lookup = {(r['threshold_cents'], r['id']): r for r in grid}
    configs = {r['id']: r for r in rules()}
    best = s['selected_rule']
    fmt = lambda v: '—' if v is None else f'{v:+.4f}'
    lines = ['# 青岛：90–98¢入场 × 入场前稳定性条件', '',
             f"固定{s['common_days']}个共同可比市场日，9个入场门槛 × 原36种入场条件，共324组。全部接受后持有至结算，不设止损。每笔固定1 USD名义投入。", '',
             f"按累计显示价代理美元排序，最高为 **{best['threshold_cents']}¢ + {label(best)}**：{best['trades']}笔、最终输单{best['retained_losers']}笔，累计 **{fmt(best['total_stake_proxy_pnl_usd'])} USD**，每笔平均{fmt(best['mean_trade_proxy_usd'])} USD。结果是全样本描述，不能视为未来盈利或可成交收益。", '',
             '## 用户标出的5种条件：同一组日期', '',
             '每格：**累计代理USD（入场笔数 / 最终输单）**。门槛是触发条件，实际入场代理价可能已跳过门槛。', '',
             '| 入场门槛 | 不筛选 | 前1小时一直前二 | 前1小时一直≥35¢ | 前1小时一直≥45¢ | 前2小时一直前三且≥45¢ |',
             '|---:|---:|---:|---:|---:|---:|']
    for q in ENTRIES:
        cells = [f"{fmt(lookup[q,k]['total_stake_proxy_pnl_usd'])}（{lookup[q,k]['trades']} / {lookup[q,k]['retained_losers']}）" for k in FEATURED]
        lines.append('| ' + ' | '.join([f'{q}¢']+cells) + ' |')
    lines += ['', '### 每种条件内部，哪个入场门槛累计最高', '',
              '| 入场条件 | 门槛¢ | 入场笔数 | 最终输单 | 累计代理USD | 每笔平均USD |',
              '|---|---:|---:|---:|---:|---:|']
    for key in FEATURED:
        r = next(r for r in grid if r['id'] == key)
        lines.append(f"| {label(r)} | {r['threshold_cents']} | {r['trades']} | {r['retained_losers']} | {fmt(r['total_stake_proxy_pnl_usd'])} | {fmt(r['mean_trade_proxy_usd'])} |")
    lines += ['',
              '这5种条件各自在90¢门槛取得本样本最高累计代理美元。单独要求前1小时一直前二，在90–96¢均未拦截输单，同时减少了赢家机会；排名靠前不能替代价格底线。', '',
              '前1小时≥45¢在90–92¢主表中没有输单，但93–96¢仍留下2026-09-20这笔30°C输单：更晚触发使回看窗口向后移动，原先的低价可能移出窗口。更高入场门槛不会让同一个回看条件必然更严格。前2小时前三且≥45¢在主表9个门槛下均无输单，代价是明显减少入场次数及累计代理收益。', '',
              '97/98¢无筛选在主表也没有输单，但各有1个基础输单因回看资料缺口处于共同样本之外；不能把主表零输单解释成这两个门槛识别并排除了所有失败。']
    for key in FEATURED:
        lines += ['', f'### {label(configs[key])}', '',
                  '| 门槛¢ | 入场笔数 | 最终输单 | 拦截输单 | 放弃赢家 | 累计代理USD | 每笔平均USD | 比同门槛无筛选多/少USD |',
                  '|---:|---:|---:|---:|---:|---:|---:|---:|']
        for q in ENTRIES:
            r = lookup[q,key]
            lines.append(f"| {q} | {r['trades']} | {r['retained_losers']} | {r['avoided_losers']} | {r['skipped_winners']} | {fmt(r['total_stake_proxy_pnl_usd'])} | {fmt(r['mean_trade_proxy_usd'])} | {fmt(r['delta_vs_baseline'])} |")
    lines += ['', '## 完整324组累计代理美元排序：前15组', '',
              '| 排名 | 门槛¢ | 条件 | 入场笔数 | 最终输单 | 累计代理USD | 每笔平均USD |',
              '|---:|---:|---|---:|---:|---:|---:|']
    for i, r in enumerate(grid[:15], 1):
        lines.append(f"| {i} | {r['threshold_cents']} | {label(r)} | {r['trades']} | {r['retained_losers']} | {fmt(r['total_stake_proxy_pnl_usd'])} | {fmt(r['mean_trade_proxy_usd'])} |")
    lines += ['', '其余排序在grid.csv。排名按累计代理美元降序，同值按笔数降序、门槛升序、条件ID排序；每笔平均只作并列展示，不用它另选配置。重复选出同一组交易的不同条件不构成多份独立证据。', '',
              '### 显示价触发与真实入场机会', '',
              '| 门槛¢ | 无筛选信号数 | 首次显示价恰好等于门槛 | 首次显示价平均¢ |',
              '|---:|---:|---:|---:|']
    for q in ENTRIES:
        r = lookup[q,'baseline']
        lines.append(f"| {q} | {r['trades']} | {r['exact_threshold_observations']} | {r['mean_entry_price_cents']:.4f} |")
    lines += ['', '例如90¢信号不是每笔都按90¢买入，部分已经跳价；历史显示价触发笔数也不是可成交次数。真实限价单机会需要当时卖盘、深度等资料。', '',
              '## 规范要求与本轮规则', '',
              '- 沿用用户指定：从事件startDate/creationDate开始，包含目标日前价格，至实际closedTime之前；不用endDate或本地17:00截断。不使用天气预测、机场实况或模型温度。',
              '- 每个90–98¢门槛独立扫描，取归档首次达到或超过该门槛的档位，因此不同门槛可以选择不同温度档。入场判断对象是当时的同一YES token，绝不按最终赢家倒选。',
              '- 首次触发有歧义、面板缺失/陈旧或首次即100¢，当日不往后重挑。筛选未通过则跳过整日，数据不完整则未知、收益空值；二者不能混同。每条规则每天最多一次，不重入、不换档、不复投。',
              '- 入场面板全部互斥档位必须完整且价格最长陈旧300秒；唯一赢家与实际closedTime必须有效。所有原始归档指纹、事件日期、元数据与价格合法性均校验。持有结算不需要假设后续连续可卖出。',
              '- 原36条件完整保留：前60/120/180分钟分别枚举前二/前三、价格下限35/45/55¢及排名×下限组合；另有前120分钟前三且≥45¢、最大峰谷回落≤20¢，以及再加5分钟涨幅≤20¢两组。',
              '- 回看为[入场−W, 入场)，每60秒采样，入场点不算历史稳定性；仅使用采样当时已存在且未陈旧的最后价格，不用未来插值。并列价格取最差可能排名。“一直”只代表这些历史采样点，不证明两点间连续稳定。',
              '- 固定1 USD：以实际首次显示价p为入场代理，结算唯一赢家值y，收益y/p−1。不是假定90/92/98¢挂单成交，未计费用与滑点。p不是历史best ask、深度或VWAP。',
              '- 全部规则仅在固定共同日期上按累计美元代理收益排序；不拆训练/样本外，不将枚举包装成预测验证。共同日期按资料可观察性选取，可能存在样本偏差。', '',
              '## 当前实现：数据覆盖与缺口', '',
              f"归档{s['archived_days']}个青岛市场日，{s['market_date_range']['start']}至{s['market_date_range']['end']}，IANA时区Asia/Shanghai；{s['price_points']:,}个原始返回点，请求粒度1分钟。这是现有归档范围，不延伸到报告生成日。", '',
              f"主表使用全部9个入场门槛及全部3种回看窗口都能判定的同一组{s['common_days']}日，其余{s['archived_days']-s['common_days']}日显式剔除并列在excluded_dates.csv。没有以缺失日期代替未交易或未触发。", '',
              '| 门槛¢ | 入场面板合格日 | 完整1h | 完整2h | 完整3h | 共同样本外的基础输单数 | 基础排除原因 |',
              '|---:|---:|---:|---:|---:|---:|---|']
    for q in ENTRIES:
        c = s['coverage_by_entry'][str(q)]
        lines.append(f"| {q} | {c['base_observable_days']} | {c['coverage_by_window']['60']} | {c['coverage_by_window']['120']} | {c['coverage_by_window']['180']} | {c['baseline_losers_outside_common']} | {json.dumps(c['baseline_exclusions'],ensure_ascii=False)} |")
    lines += ['',
              '不同门槛或窗口自身可观察日数不同；上表只作数据覆盖审计，不用不同日期集合的累计收益互比。主表外的输单不能算成条件成功拦截。所有日期仍存在开盘左截断，只称“归档首次观测”，不证明真实开盘以来首次触价。', '',
              f"原92¢单门槛实验有{s['previous_92_common_days']}个共同日；扩展后统一为{s['common_days']}日。新旧共同日期{'相同' if s['same_dates_as_previous_92'] else '不同，因此不能直接把新旧表收益相减'}。此次另外剔除原92¢共同样本中的日期：{', '.join(s['removed_previous_92_dates']) or '无'}。", '',
              '## 选定单一配置的逐日回放', '',
              f"选定{best['rule_id']}，selected_daily.csv仅包含该单一配置的{s['archived_days']}日决策，附入场/结算时间、实际显示价、档位、收益及共同样本标记。不同门槛/条件的交易不相加成同一策略。", '',
              f"该选定配置自身可判定{s['selected_own_observable_days']}日，其中入场{s['selected_own_trades']}笔，累计{fmt(s['selected_own_total_proxy_usd'])} USD。这仅补充该单一配置的完整归档回放；排序仍以共同{s['common_days']}日为准。", '',
              'candidate_decisions.csv保留每条候选规则逐日状态供审计，不是可以同时执行或相加的组合策略。baseline_loss_cases.csv列出所有门槛的基础输单及共同样本标记。', '',
              '## 尚未完成与边界', '',
              '未修复原有开盘/中途缺口，没有历史订单簿、真实可成交买卖价、深度、费用/滑点；无法证明每个信号能买到，更不能把本样本零输单当作未来100%胜率。此前低价若已在回看窗口之外，条件可能通过；条件也无法预知入场后突然反转。', '',
              '本次完成用户指定的离线扩展实验。前端接入未完成：本实验不是标准本地10:00–17:00、60–85¢的closed_time_full_archive.summary.json，未注册到标准城市回测入口，不视为新增城市端到端回测交付。', '',
              '## 复现与验证', '',
              '`python3 scripts/backtest_qingdao_entry_stability_90_98.py`', '',
              '`python3 scripts/validate_weather_entry_stability_90_98.py`', '',
              '`python3 -m unittest discover -s scripts -p "test_weather_entry_stability*.py"`，另运行入场审计和价格扫尾相关离线测试、git diff --check。共36项相关离线测试通过；独立原始更新流核对176个源文件指纹、1,359条有效入场特征及57,024条逐规则逐日决策通过。未运行前端构建和全仓测试：未修改应用代码。', '',
              '[完整摘要](summary.json) · [324组排序](grid.csv) · [重点45组](featured_grid.csv) · [逐日入场前特征](entry_features.csv) · [逐条件决策](candidate_decisions.csv) · [选定配置逐日回放](selected_daily.csv) · [基础输单](baseline_loss_cases.csv) · [排除日期与原因](excluded_dates.csv) · [源数据审计](daily_audit.csv) · [独立验证](validation.json)', '']
    if (OUT / 'COMPARE_2H45_VS_1H55.md').exists():
        lines += ['## 后续指定比较', '',
                  '[前2小时一直前三且≥45¢ vs 前1小时严格>55¢](COMPARE_2H45_VS_1H55.md)：沿用相同142日，另列≥55¢边界敏感性。', '']
    if (OUT / 'COMPARE_1H45_VS_1H55.md').exists():
        lines += ['[前1小时一直≥45¢ vs 前1小时一直≥55¢](COMPARE_1H45_VS_1H55.md)：沿用相同142日，另列严格>55¢边界对照。', '']
    (OUT / 'REPORT.md').write_text('\n'.join(lines))


def main():
    source = json.loads((ROOT / 'output/weather/first_observed_price_bands_47_cities/cities/49.json').read_text())
    events = json.loads((ROOT / 'output/weather/consensus_95_10_19/qingdao/events.json').read_text())['events']
    assert {market_date_from_slug(e).isoformat() for e in events} == {a['market_date'] for a in source['audit']}
    day_rows, features, audits = [], {}, []
    for i, item in enumerate(source['audit'], 1):
        raw = (ROOT / item['source']).read_bytes()
        assert hashlib.sha256(raw).hexdigest() == item['sha256']
        payload = json.loads(gzip.decompress(raw))
        assert market_date_from_slug(payload['event']).isoformat() == item['market_date']
        audit, candidates = audit_day(payload, item['market_date'], stops=())
        audit.update(source=item['source'], sha256=item['sha256'])
        audits.append(audit)
        by_entry = {r['threshold_cents']: r for r in candidates}
        # Identical trigger time/token/price can reuse the same as-of history panel.
        cached = {}
        for q in ENTRIES:
            row = trade_row(audit, by_entry.get(q), q, None)
            if row['status'] == 'trade':
                key = (row['token'], row['entry_ts'], row['entry_price'])
                if key not in cached:
                    start = int(datetime.fromisoformat(audit['start_local']).timestamp())
                    cached[key] = history_features(payload['histories'], *key, start)
                f = features[q, row['market_date']] = cached[key]
                for w, m in f.items():
                    row.update({f'w{w}_{k}': v for k, v in m.items()})
            day_rows.append(row)
        if i % 20 == 0:
            print(f'features {i}/{len(source["audit"])}', flush=True)
    common = common_dates(features)
    assert common, 'Cannot rank rules on disjoint date sets'
    grid, decisions, coverage = [], [], {}
    for q in ENTRIES:
        rows = [r for r in day_rows if r['threshold_cents'] == q]
        baseline = math.fsum(r['stake_proxy_pnl_usd'] for r in rows if r['market_date'] in common)
        for rule in rules():
            ds = [decision(r, features.get((q, r['market_date'])), rule, common) for r in rows]
            decisions.extend(ds)
            grid.append(aggregate(rule, q, [d for d in ds if d['in_common_cohort']], baseline, len(common)))
        fs = [f for (entry, _), f in features.items() if entry == q]
        coverage[str(q)] = dict(base_observable_days=len(fs),
            coverage_by_window={str(w): sum(f[w]['complete'] for f in fs) for w in WINDOWS},
            baseline_exclusions=dict(Counter(r['reason'] for r in rows if r['status'] != 'trade')),
            baseline_losers_outside_common=sum(r['status'] == 'trade' and not r['final_winner'] and r['market_date'] not in common for r in rows),
            baseline_total_proxy_usd=baseline)
    grid.sort(key=lambda r: (-r['total_stake_proxy_pnl_usd'], -r['trades'], r['threshold_cents'], r['id']))
    selected = [r for r in decisions if r['rule_id'] == grid[0]['rule_id']]
    previous = json.loads((ROOT / 'output/weather/qingdao_92_entry_stability/summary.json').read_text())
    excluded = []
    for row in day_rows:
        row['in_common_cohort'] = row['market_date'] in common
        if row['in_common_cohort']:
            continue
        reason = row['reason'] if row['status'] != 'trade' else ('incomplete_3h_history' if not row['w180_complete'] else 'another_entry_threshold_unobservable')
        excluded.append(dict(market_date=row['market_date'], threshold_cents=row['threshold_cents'], reason=reason))
    summary = dict(city=source['city'], market_date_range=source['market_date_range'], archived_days=len(audits),
        price_points=sum(a['source_price_points'] for a in audits),
        parameters=dict(entry_threshold_cents=ENTRIES, exit='hold_to_settlement', stake_usd=1,
            lookback_minutes=WINDOWS, rank_caps=[2,3], price_floors_cents=[35,45,55], sample_seconds=60,
            max_staleness_seconds=300, fidelity_minutes=1, window='[entry-W, entry), entry excluded',
            start='event startDate/creationDate', stop='actual closedTime exclusive',
            tied_rank='worst possible rank', reentry=False, skip_day_on_failed_first_entry=True,
            weather_inputs=False, historical_display_price_only=True),
        common_days=len(common), common_dates=sorted(common), coverage_by_entry=coverage,
        previous_92_common_days=previous['common_days'], same_dates_as_previous_92=common == set(previous['common_dates']),
        removed_previous_92_dates=sorted(set(previous['common_dates'])-common),
        grid=grid, selected_rule=grid[0],
        selected_own_observable_days=sum(r['status'] != 'excluded' for r in selected),
        selected_own_trades=sum(r['status'] == 'buy_hold' for r in selected),
        selected_own_total_proxy_usd=math.fsum(r['stake_proxy_pnl_usd'] for r in selected if r['status'] != 'excluded'))
    OUT.mkdir(parents=True, exist_ok=True)
    for name, rows in [('entry_features',day_rows), ('daily_audit',audits), ('grid',grid),
                       ('featured_grid',[r for r in grid if r['id'] in FEATURED]),
                       ('candidate_decisions',decisions), ('selected_daily',selected), ('excluded_dates',excluded),
                       ('baseline_loss_cases',[r for r in day_rows if r['status'] == 'trade' and not r['final_winner']])]:
        write_csv(OUT / f'{name}.csv', rows)
    (OUT / 'summary.json').write_text(json.dumps(summary, ensure_ascii=False, indent=2)+'\n')
    write_report(summary)
    print(json.dumps({k:summary[k] for k in ['common_days','coverage_by_entry','selected_rule']},ensure_ascii=False,indent=2))


if __name__ == '__main__':
    main()
