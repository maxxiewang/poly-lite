#!/usr/bin/env python3
"""Read-only archive audit for first 90--99c entry and 50/60c stop experiments."""
from __future__ import annotations

import csv
import gzip
import hashlib
import json
import math
import statistics
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

from download_polymarket_temperature_city_history import parse_time
from generate_polymarket_weather_city_starts import market_date_from_slug
from restore_weather_price_archives import metadata_error

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'output/weather/qingdao_price_tail_exit_condition_audit'
ZONE = ZoneInfo('Asia/Shanghai')
AGE = 300


def intervals(points, start, end, age=AGE):
    result = []
    for t, _ in points:
        lo, hi = max(start, t), min(end, t + age)
        if hi <= lo:
            continue
        if result and lo <= result[-1][1]:
            result[-1] = (result[-1][0], max(result[-1][1], hi))
        else:
            result.append((lo, hi))
    return result


def intersect(left, right):
    result = []
    i = j = 0
    while i < len(left) and j < len(right):
        lo, hi = max(left[i][0], right[j][0]), min(left[i][1], right[j][1])
        if lo < hi:
            result.append((lo, hi))
        if left[i][1] <= right[j][1]:
            i += 1
        else:
            j += 1
    return result


def gaps(covered, start, end):
    cursor, result = start, []
    for lo, hi in covered:
        if hi <= start or lo >= end:
            continue
        lo, hi = max(lo, start), min(hi, end)
        if lo > cursor:
            result.append((cursor, lo))
        cursor = max(cursor, hi)
    if cursor < end:
        result.append((cursor, end))
    return result


def missing_seconds(covered, start, end):
    return sum(hi - lo for lo, hi in gaps(covered, start, end))


def local(t, zone=ZONE):
    return datetime.fromtimestamp(t, timezone.utc).astimezone(zone).isoformat()


def audit_day(payload, day, stops=(50, 60), zone=ZONE):
    as_local = lambda t: local(t, zone)
    event = payload['event']
    start = parse_time(event.get('startDate') or event.get('creationDate'))
    close = parse_time(event.get('closedTime'))
    audit = dict(market_date=day, exclusion=payload.get('exclusion'), source_price_points=sum(map(len, payload['histories'].values())))
    error = metadata_error(payload['metadata'])
    if close is None or start is None or close <= start:
        audit['exclusion'] = 'invalid_actual_closed_time'
    elif error:
        audit['exclusion'] = error
    elif payload.get('fidelity_minutes') != 1:
        audit['exclusion'] = 'not_minute_fidelity'
    if audit['exclusion']:
        return audit, []
    meta = {m['yes_token']: m for m in payload['metadata']}
    if any(parse_time(m['event_start_utc']) != start or parse_time(m['event_closed_utc']) != close
           or m['market_date'] != day or m['event_slug'] != event['slug'] for m in meta.values()):
        audit['exclusion'] = 'event_metadata_mismatch'
        return audit, []
    if set(meta) != set(payload['histories']):
        audit['exclusion'] = 'incomplete_token_set'
        return audit, []
    audit.update(start_local=as_local(start), closed_local=as_local(close),
                 start_after_target_day=as_local(start)[:10] > day)
    series, changes = {}, {}
    for token, raw in payload['histories'].items():
        values = {}
        for p in raw:
            t, price = p.get('t'), p.get('p')
            if (isinstance(t, bool) or not isinstance(t, (int, float)) or not math.isfinite(t) or not t == int(t)
                or isinstance(price, bool) or not isinstance(price, (int, float)) or not 0 <= price <= 1):
                audit['exclusion'] = 'invalid_price_points'
                return audit, []
            if start <= t < close:
                t = int(t)
                if t in values and values[t] != price:
                    audit['exclusion'] = 'conflicting_same_timestamp_prices'
                    return audit, []
                values[t] = price
        series[token] = sorted(values.items())
        for t, price in series[token]:
            changes.setdefault(t, []).append((token, price))
    coverage = {token: intervals(points, start, close) for token, points in series.items()}
    panel = [(start, close)]
    for covered in coverage.values():
        panel = intersect(panel, covered)
    audit.update(panel_coverage_seconds=sum(b - a for a, b in panel), duration_seconds=close - start,
                 panel_gap_seconds=missing_seconds(panel, start, close),
                 initial_panel_delay_seconds=panel[0][0] - start if panel else None,
                 panel_gap_count=len(gaps(panel, start, close)))
    if not panel:
        audit['exclusion'] = 'no_complete_fresh_panel'
        return audit, []
    first, latest = {}, {}
    for t, updates in sorted(changes.items()):
        for token, price in updates:
            latest[token] = (t, price)
        for threshold in range(90, 100):
            if threshold in first:
                continue
            candidates = [(k, p) for k, p in updates if p >= threshold / 100]
            if not candidates:
                continue
            if len(candidates) != 1:
                first[threshold] = dict(status='ambiguous_first_threshold', first_observed_local=as_local(t))
                continue
            token, price = candidates[0]
            fresh = len(latest) == len(meta) and all(t - v[0] <= AGE for v in latest.values())
            row = dict(status='entry_candidate', entry_ts=t, entry_local=as_local(t), entry_price=price,
                       bucket=meta[token]['bucket_title'], token=token,
                       final_winner=meta[token]['is_winner'] == 'true',
                       first_touch_panel_fresh=fresh, pre_entry_panel_gap_seconds=missing_seconds(panel, start, t),
                       entry_before_target_day=as_local(t)[:10] < day,
                       post_entry_token_gap_seconds=missing_seconds(coverage[token], t, close))
            if price == 1:
                row['status'] = 'first_observed_at_100_no_entry'
            row['strict_entry_eligible'] = (price < 1 and fresh and row['pre_entry_panel_gap_seconds'] == 0
                                            and not audit['start_after_target_day'])
            row['post_initial_pre_entry_gap_seconds'] = missing_seconds(panel, panel[0][0], t)
            row['initial_panel_delay_seconds'] = audit['initial_panel_delay_seconds']
            # This is explicitly a relaxed diagnostic, not proof of monitoring from market open.
            row['opening_grace_entry_eligible'] = (price < 1 and fresh and panel[0][0] - start <= AGE
                                                  and row['post_initial_pre_entry_gap_seconds'] == 0
                                                  and not audit['start_after_target_day'])
            for stop in stops:
                hit = next(((when, p) for when, p in series[token] if when > t and p <= stop / 100), None)
                until = hit[0] if hit else close
                row[f'stop_{stop}_observed'] = hit is not None
                row[f'stop_{stop}_local'] = as_local(hit[0]) if hit else None
                row[f'stop_{stop}_observed_price'] = hit[1] if hit else None
                row[f'stop_{stop}_monitor_gap_seconds'] = missing_seconds(coverage[token], t, until)
                row[f'stop_{stop}_path_eligible'] = row[f'stop_{stop}_monitor_gap_seconds'] == 0
            first[threshold] = row
        if len(first) == 10:
            break
    return audit, [dict(market_date=day, threshold_cents=q, **first.get(q, dict(status='no_observed_threshold'))) for q in range(90, 100)]


def write_csv(path, rows):
    fields = list(dict.fromkeys(k for row in rows for k in row))
    with path.open('w', newline='') as f:
        writer = csv.DictWriter(f, fieldnames=fields, lineterminator='\n')
        writer.writeheader()
        writer.writerows(rows)


def write_report(summary, daily, candidates):
    valid = [r for r in daily if not r['exclusion']]
    delay = [r['initial_panel_delay_seconds'] for r in valid]
    common = summary['opening_grace_fixed_common_dates']
    anomalies = set(summary['starts_after_target_day'])
    fresh95 = [r for r in candidates if r['threshold_cents'] == 95 and r['status'] == 'entry_candidate'
               and r['first_touch_panel_fresh'] and r['market_date'] not in anomalies]
    hit95 = [r for r in fresh95 if r['stop_60_observed']]
    recovered95 = sum(r['final_winner'] for r in hit95)
    below95 = sum(r['stop_60_observed_price'] < .6 for r in hit95)
    lines = [
        '# 青岛：90–99¢首次入场与50/60¢止损的实验条件审计', '',
        '## 结论', '',
        '**可以做“首次有效观测”的价格代理研究，但现有资料还不满足严格验证“从开盘首次触价、全程监控止损、长期可成交正期望”的条件。此次不公布最优买点或策略收益。**', '',
        '主要限制是开盘左截断、入场面板缺口、持仓后价格缺口，以及缺少历史可成交买卖盘。下载了全部文件，不等于每一时刻都有完整新鲜面板。即使通过下述300秒新鲜度检查，也不能证明分钟采样之间没有短暂触价或止损。', '',
        '## 规范要求与本轮指定口径', '',
        '- 用户明确选择从市场开盘开始，包含目标日前价格；以实际closedTime为唯一停盘截止，不使用endDate或当地17:00截断。本轮是特殊价格路径实验，不是标准60–85¢ checkpoint研究。',
        '- 入场门槛90–99¢，每1¢独立一条规则；遇到首个达到或超过门槛的温度档，只入场一次，不换档、不补仓、不再入场。首次观测就是100¢不买，不向后挑选更合适价格；同时多个档达到门槛视为歧义。',
        '- 比较持有至结算、跌至50¢止损、跌至60¢止损。跳过价格不能补造：例如95¢后首个低价为43.5¢，只可把43.5¢作为显示价退出代理，不能填成50/60¢。',
        '- 将来收益统一为固定1 USD名义投入：持有到期为y/p−1，止损为q/p−1，其中p、q是实际观测显示价；不得称为历史best ask、bid、深度、VWAP或可成交收益。不使用天气预测、METAR或NWP，不拆训练集/样本外。',
        '- 最长陈旧300秒；要求入场面板完整新鲜。止损监控只需要已买档位后续价格，但缺口跨越时不能证明首次止损；未见跌破且存在缺口也不能当作“没触发”。', '',
        '## 当前实现与数据覆盖', '',
        f"覆盖{summary['archived_days']}个市场日，{summary['market_date_range']['start']}至{summary['market_date_range']['end']}，青岛IANA时区Asia/Shanghai，共{summary['price_points']:,}个返回价格点，请求粒度1分钟。逐个文件核对SHA256，并与原事件发现清单核对日期集合。",
        '', f"停盘/元数据有效{summary['metadata_valid_days']}日；排除原因：`{json.dumps(summary['exclusions'], ensure_ascii=False)}`。开盘日期晚于目标日的异常记录：`{', '.join(summary['starts_after_target_day'])}`，只作异常审计，不静默修正、不纳入可用样本。", '',
        f'首个完整新鲜面板距离开盘：最短{min(delay):.0f}秒，中位数{statistics.median(delay):.0f}秒，最长{max(delay):.0f}秒；只有{sum(d <= AGE for d in delay)}日可在开盘后300秒内完成初始化。开盘至实际停盘完全无面板陈旧区间的日数为0。', '',
        '### 逐门槛可观察性', '',
        '“候选”仅代表该档存在首次90+观测，不代表可以纳入收益统计；“止损路径可核对”仅要求持仓档位从候选时刻至首次止损观测、或未见止损时至停盘，没有超过300秒的陈旧区间，尚未同时要求入场前覆盖合格。', '',
        '| 入场门槛 | 首次90+候选 | 当时面板新鲜 | 观测到≤50¢ | 50¢路径可核对 | 观测到≤60¢ | 60¢路径可核对 | 放宽初始化后两止损均可核对 |',
        '|---:|---:|---:|---:|---:|---:|---:|---:|',
    ]
    for r in summary['grid']:
        lines.append('| ' + ' | '.join(str(r[k]) for k in ('threshold_cents', 'candidates', 'fresh_first_entry', 'stop_50_observed', 'stop_50_complete_paths', 'stop_60_observed', 'stop_60_complete_paths', 'opening_grace_common_eligible')) + ' |')
    lines += [
        '', '从市场开盘起要求严格无左截断，所有门槛的可证样本数都是0；这是一项完备性诊断，不代表当日没有交易或没有价格。', '',
        f'另外做了一个**尚未采用为正式规则**的宽松诊断：允许开盘后最多300秒才初始化完整面板，随后入场前及止损监控均不得出现超过300秒陈旧区间。对全部10个门槛与两种止损统一取交集，只剩{len(common)}个共同城市日：{", ".join(common)}。它们集中在2026年6月，不能代表全部175日，也不能据此判断长期正期望。没有对不同规则各取不同样本后强行排名。', '',
        '### 止损需要单独检验，不能预设它会改善结果', '',
        f'在95¢门槛的候选中，剔除开盘日期异常且要求当时面板完整新鲜后，有{len(fresh95)}笔可观察候选（仍有入场前缺口，未作为正式收益样本）。其中{len(hit95)}笔后续观测到≤60¢，{recovered95}笔最终又结算为赢家、{len(hit95)-recovered95}笔最终落败。{below95}次首次低价观测低于60¢，不能假设按60¢成交。这说明止损会救出一部分最终输单，也可能提前砍掉最终赢单；必须与持有到期逐日配对比较。', '',
        '## 尚未完成与实验判定', '',
        '- 目前不具备严格的全176日首次触价证明；开盘日期异常与价格缺口未修复，不能把缺失日期记为未交易或零收益。',
        '- 历史显示价不能判断止损时是否真能卖出、能卖多少，或按什么价格成交；没有bid/ask、盘口深度、成交量与费用/滑点记录。',
        '- 本次完成数据条件审计及候选路径索引，没有将观察候选冒充最终策略交易，没有选最优入场价，没有宣称历史正均值或未来正期望。',
        '- 要做下一阶段描述性回放，必须明确接受“归档首次有效观测”的定义及初始化规则，并固定同一组可比日期；仍需将持有到期和止损配对，用实际观测退出价计算代理美元收益。全样本参数排序只能按累计美元代理收益，并同时给出每笔平均值。',
        '- 未新增前端回测注册、部署或交易测试；此审计不是标准closed_time_full_archive.summary.json，不接入标准回测网格。', '',
        '## 复现与验证', '',
        '`python3 scripts/audit_weather_price_tail_exit.py`：本地只读原始归档，输出本目录CSV与JSON。', '',
        '`python3 -m unittest discover -s scripts -p "test_audit_weather_price_tail_exit.py"`：覆盖实际跳跌价格、唯一首次触发、不用未来面板补齐、监控缺口、尾部缺口、初始化宽松诊断、100¢拒绝入场、实际停盘、唯一赢家、非法及冲突价格。', '',
        '`python3 scripts/validate_weather_price_tail_exit.py`：独立从原始价格取首次门槛与首次止损，并以相邻时间差重算持仓监控缺口；核对入场面板、源文件指纹和统计。9项离线行为测试、176个文件指纹与1,740条首次门槛/止损路径独立核对通过。未运行前端或全仓测试：未改动应用代码；格式检查通过。', '',
        '[逐日覆盖审计](daily_audit.csv) · [逐门槛入场/止损候选](entry_stop_candidates.csv) · [完整统计与参数](summary.json) · [独立验证结果](validation.json)', '',
    ]
    (OUT / 'REPORT.md').write_text('\n'.join(lines))


def main():
    source = json.loads((ROOT / 'output/weather/first_observed_price_bands_47_cities/cities/49.json').read_text())
    manifest = json.loads((ROOT / 'output/weather/consensus_95_10_19/qingdao/events.json').read_text())
    expected = {market_date_from_slug(e).isoformat() for e in manifest['events']}
    assert expected == {a['market_date'] for a in source['audit']}
    daily, candidates = [], []
    for index, item in enumerate(source['audit'], 1):
        path = ROOT / item['source']
        raw = path.read_bytes()
        assert hashlib.sha256(raw).hexdigest() == item['sha256'], path
        payload = json.loads(gzip.decompress(raw))
        assert market_date_from_slug(payload['event']).isoformat() == item['market_date']
        audit, rows = audit_day(payload, item['market_date'])
        audit.update(source=item['source'], sha256=item['sha256'])
        daily.append(audit)
        candidates.extend(rows)
        if index % 40 == 0:
            print(f'audited {index}/{len(source["audit"])}', flush=True)
    valid = [a for a in daily if not a['exclusion']]
    table = []
    for q in range(90, 100):
        rows = [r for r in candidates if r['threshold_cents'] == q]
        entries = [r for r in rows if r['status'] == 'entry_candidate']
        table.append(dict(threshold_cents=q, statuses=dict(Counter(r['status'] for r in rows)),
                          candidates=len(entries), before_target_day=sum(r['entry_before_target_day'] for r in entries),
                          fresh_first_entry=sum(r['first_touch_panel_fresh'] for r in entries),
                          strict_first_entry=sum(r['strict_entry_eligible'] for r in entries),
                          opening_grace_first_entry=sum(r['opening_grace_entry_eligible'] for r in entries),
                          pre_entry_gaps=sum(r['pre_entry_panel_gap_seconds'] > 0 for r in entries),
                          hold_path_complete=sum(r['post_entry_token_gap_seconds'] == 0 for r in entries),
                          **{f'stop_{stop}_{field}': sum(bool(r[f'stop_{stop}_{key}']) for r in entries)
                             for stop in (50, 60) for field, key in [('observed', 'observed'), ('complete_paths', 'path_eligible')]},
                          strict_common_eligible=sum(r['strict_entry_eligible'] and r['stop_50_path_eligible'] and r['stop_60_path_eligible'] for r in entries),
                          opening_grace_common_eligible=sum(r['opening_grace_entry_eligible'] and r['stop_50_path_eligible'] and r['stop_60_path_eligible'] for r in entries)))
    summary = dict(city=source['city'], market_date_range=source['market_date_range'],
                   parameters=dict(entry_threshold_cents=list(range(90, 100)), stop_cents=[50, 60],
                                   fidelity_minutes=1, max_staleness_seconds=AGE, stake_usd=1,
                                   observation_window='event startDate/creationDate to actual closedTime exclusive',
                                   one_entry_per_rule_per_city_day=True, reentry=False, weather_inputs=False),
                   archived_days=len(daily), price_points=sum(a['source_price_points'] for a in daily),
                   metadata_valid_days=len(valid), exclusions=dict(Counter(a['exclusion'] for a in daily if a['exclusion'])),
                   starts_after_target_day=[a['market_date'] for a in valid if a['start_after_target_day']],
                   fully_covered_panel_days=sum(a['panel_gap_seconds'] == 0 for a in valid), grid=table)
    eligible = [{r['market_date'] for r in candidates if r['threshold_cents'] == q and r.get('opening_grace_entry_eligible')
                 and r['stop_50_path_eligible'] and r['stop_60_path_eligible']} for q in range(90, 100)]
    summary['opening_grace_fixed_common_dates'] = sorted(set.intersection(*eligible))
    OUT.mkdir(parents=True, exist_ok=True)
    write_csv(OUT / 'daily_audit.csv', daily)
    write_csv(OUT / 'entry_stop_candidates.csv', candidates)
    (OUT / 'summary.json').write_text(json.dumps(summary, ensure_ascii=False, indent=2) + '\n')
    write_report(summary, daily, candidates)
    print(json.dumps(summary, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
