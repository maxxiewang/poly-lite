"""Replay the first observable current-rule entry per local market day."""

import argparse
import json
import math
from bisect import bisect_left, bisect_right
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor
from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo

from audit_selected9_high_price_stability import (
    CITIES, MAX_AGE, OUT, ROOT, archived_days, metadata_error, parse_time, recent_days, write_csv,
)

RESULT = OUT / 'entry_proxy'
THRESHOLDS = dict.fromkeys(CITIES, 90) | {44: 93, 47: 91}
HIGH_THRESHOLDS = (93, 94, 95, 96)
RECENT_START = '2026-10-21'


def window_passes(times, prices, at):
    begin = at - 3600
    index = bisect_right(times, begin) - 1
    end = bisect_left(times, at)
    found = prices[max(index, 0):end]
    if found and min(found) < .65:
        return False
    if index < 0 or not all(sample - times[bisect_right(times, sample, index, end) - 1] <= MAX_AGE
                            for sample in range(begin, at, 60)):
        return None
    return True


def first_entry(histories, start, stop, threshold):
    return first_entries(histories, start, stop, (threshold,))[threshold]


def first_entries(histories, start, stop, thresholds):
    changes = defaultdict(list)
    series = {}
    for token, points in histories.items():
        ordered = sorted({point['t']: point['p'] for point in points
                          if point['t'] < stop and 0 <= point['p'] <= 1}.items())
        times, prices = series[token] = ([stamp for stamp, _ in ordered], [price for _, price in ordered])
        index = bisect_right(times, start) - 1
        for position in range(max(index, 0), len(times)):
            stamp = times[position]
            expiry = stamp + MAX_AGE + 1
            if expiry <= start:
                continue
            changes[max(stamp, start)].append((token, prices[position]))
            if expiry < stop and (position + 1 == len(times) or times[position + 1] > expiry):
                changes[expiry].append((token, None))
    timeline = sorted({start, stop, *changes})
    quotes = {}
    gaps = 0
    unknown_window = dict.fromkeys(thresholds, 0)
    results = {}
    for stamp, boundary in zip(timeline, timeline[1:]):
        for token, price in changes[stamp]:
            if price is None:
                quotes.pop(token, None)
            else:
                quotes[token] = price
        if len(quotes) != len(series):
            gaps += boundary - stamp
            continue
        candidates = {threshold: [token for token, price in quotes.items() if threshold <= price < .98]
                      for threshold in thresholds if threshold not in results}
        candidates = {threshold: tokens for threshold, tokens in candidates.items() if tokens}
        if not candidates:
            continue
        active_tokens = {token for tokens in candidates.values() for token in tokens}
        next_tick = stamp + 5 - stamp % 5
        for at in (stamp, *range(next_tick, boundary, 5)):
            checks = {token: window_passes(*series[token], at) for token in active_tokens}
            for threshold, tokens in candidates.items():
                if threshold in results:
                    continue
                if any(checks[token] is None for token in tokens):
                    unknown_window[threshold] += 1
                    continue
                eligible = [token for token in tokens if checks[token]]
                if len(eligible) == 1:
                    token = eligible[0]
                    results[threshold] = dict(status='entry', token=token, entry_ts=at, display_price=quotes[token],
                                              incomplete_panel_seconds_before_decision=gaps,
                                              unknown_window_checks=unknown_window[threshold])
            if len(results) == len(thresholds):
                return results
            if all(threshold in results for threshold in candidates):
                break
    for threshold in thresholds:
        if threshold not in results:
            unknown = unknown_window[threshold]
            results[threshold] = dict(status='unknown_no_entry' if gaps or unknown else 'no_entry',
                                      incomplete_panel_seconds_before_decision=gaps, unknown_window_checks=unknown)
    return results


def audit_city(job):
    city_id, price_grid = job
    slug = CITIES[city_id]
    roster = ROOT / 'output/weather/selected_18_cities_entry_1h_floor65/summary.json'
    city = next(row for row in json.loads(roster.read_text())['cities'] if row['city_id'] == city_id)
    zone = ZoneInfo(city['timezone'])
    recent_start = date.fromisoformat(city['market_date_end']) + timedelta(days=1)
    thresholds = sorted({THRESHOLDS[city_id], *HIGH_THRESHOLDS} if price_grid else {THRESHOLDS[city_id]})
    rows = []
    for scope, archive in [('archive', archived_days(city_id)),
                           ('recent', recent_days(OUT / 'recent', slug, recent_start))]:
        for day, meta, histories, source, error in archive:
            basic = dict(city=city['city'], city_id=city_id, timezone=zone.key, market_date=day,
                         scope=scope, source=source)
            error = error or metadata_error(meta)
            if error:
                rows.extend(dict(basic, threshold_cents=threshold, status='excluded', reason=error)
                            for threshold in thresholds)
                continue
            market_open, closed = (parse_time(meta[0][key]) for key in ('event_start_utc', 'event_closed_utc'))
            target = date.fromisoformat(day)
            local_start = int(datetime.combine(target, time.min, zone).timestamp())
            local_end = int(datetime.combine(target + timedelta(days=1), time.min, zone).timestamp())
            start, stop = max(market_open, local_start), min(closed, local_end)
            tokens = {item['yes_token']: item for item in meta}
            if start >= stop or not all(histories.get(token) for token in tokens):
                rows.extend(dict(basic, threshold_cents=threshold, status='excluded', reason='missing_history_or_local_window')
                            for threshold in thresholds)
                continue
            source_series = {token: [point for point in histories[token] if market_open <= point['t']]
                             for token in tokens}
            results = first_entries(source_series, start, stop, tuple(threshold / 100 for threshold in thresholds))
            for threshold in thresholds:
                result = results[threshold / 100]
                if result['status'] == 'entry':
                    picked = tokens[result['token']]
                    loss = picked['is_winner'] != 'true'
                    result.update(loss=loss, entry_local=datetime.fromtimestamp(result['entry_ts'], zone).isoformat(),
                                  proxy_usd=int(not loss) / result['display_price'] - 1)
                rows.append(dict(basic, threshold_cents=threshold, **result))
    assert len({(row['market_date'], row['threshold_cents']) for row in rows}) == len(rows)
    print(slug, len(rows) // len(thresholds), flush=True)
    return rows


def summarize(rows, period):
    buys = [row for row in rows if row['status'] == 'entry']
    losses = [row for row in buys if row['loss']]
    total = math.fsum(row['proxy_usd'] for row in buys)
    return dict(city=rows[0]['city'], timezone=rows[0]['timezone'], threshold_cents=rows[0]['threshold_cents'],
                period=period, start=rows[0]['market_date'], end=rows[-1]['market_date'],
                days=len(rows), entries=len(buys), losses=len(losses), loss_rate=len(losses)/len(buys) if buys else None,
                unknown_no_entry=sum(row['status'] == 'unknown_no_entry' for row in rows),
                excluded=sum(row['status'] == 'excluded' for row in rows),
                entries_with_earlier_panel_gap=sum(row['incomplete_panel_seconds_before_decision'] > 0 for row in buys),
                entries_with_earlier_unknown_window=sum(row['unknown_window_checks'] > 0 for row in buys),
                total_proxy_usd=total, mean_proxy_usd=total/len(buys) if buys else None)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--workers', type=int, default=4)
    parser.add_argument('--price-grid', action='store_true')
    args = parser.parse_args()
    with ProcessPoolExecutor(max_workers=args.workers) as executor:
        daily = [row for rows in executor.map(audit_city, [(city_id, args.price_grid) for city_id in CITIES]) for row in rows]
    by_rule = defaultdict(list)
    for row in daily:
        by_rule[row['city_id'], row['threshold_cents']].append(row)
    summary = [summarize(sample, period) for rows in by_rule.values() for period, sample in
               [('all', rows), ('same_recent_window', [row for row in rows if row['market_date'] >= RECENT_START])]]
    result_dir = OUT / 'entry_price_grid' if args.price_grid else RESULT
    result_dir.mkdir(parents=True, exist_ok=True)
    write_csv(result_dir / 'city_summary.csv', summary)
    write_csv(result_dir / 'daily.csv', daily)
    write_csv(result_dir / 'losses.csv', [row for row in daily if row.get('loss')])
    design = ('各城原门槛和93/94/95/96¢独立回放，去重，不叠加；其他参数不变。' if args.price_grid
              else '固定各城原门槛，不扫参；')
    lines = ['# 原9城：首笔显示价代理回放', '',
             f'规范与口径：{design}各城市当地目标日内，实际 closedTime 与当地午夜较早者独占截止。'
             '只取首个有且仅有一档合格的时刻。显示价在门槛至98¢（不含）之间；前60分钟60个分钟检查点全部有有效记录，'
             '且检查点和窗口内所有原始价格均不低于65¢。每次价格更新及5秒定时点重查，不要求重新跨越。'
             '本专项按运行中的目标日规则，而非标准 checkpoint 网格；卡拉奇和多伦多沿用退出前门槛。', '',
             '数据：仅用本地1分钟归档，最长陈旧300秒、要求全档当前面板新鲜、唯一赢家。'
             '归档缺口暂停判定，恢复后可计首个可观察信号；空缺中可能已经触发。缺口且未找到信号单列为未知，不等于没交易。'
             '近期对比统一使用2026-10-21至2026-11-19；全期各城范围见 city_summary.csv。', '',
             '尚未完成：没有历史买一、卖一、价差及执行记录，不能复现真实成交、终盘买卖价终止判断或生产重试。'
             '不读生产库、不修改生产、不做前端注册。每笔名义1 USD的显示价代理收益为 y/p−1，不是可成交收益。']
    for period in ('all', 'same_recent_window'):
        lines += ['', f'## {period}', '', '|城市|门槛|输单/信号|输单率|累计代理USD|每笔代理USD|缺口无已知信号|剔除|',
                  '|---|---:|---:|---:|---:|---:|---:|---:|']
        for row in sorted((row for row in summary if row['period'] == period),
                          key=lambda row: -row['total_proxy_usd'] if args.price_grid else -(row['loss_rate'] or 0)):
            rate = f"{row['loss_rate']:.2%}" if row['loss_rate'] is not None else '—'
            mean = f"{row['mean_proxy_usd']:+.4f}" if row['mean_proxy_usd'] is not None else '—'
            lines.append(f"|{row['city']}|{row['threshold_cents']}¢|{row['losses']}/{row['entries']}|{rate}|"
                         f"{row['total_proxy_usd']:+.4f}|{mean}|{row['unknown_no_entry']}|{row['excluded']}|")
    option = ' --price-grid' if args.price_grid else ''
    lines += ['', f'复现：python3 scripts/replay_selected9_entry_proxy.py{option}。逐日信号证据见 daily.csv。']
    (result_dir / 'REPORT.md').write_text('\n'.join(lines) + '\n')


if __name__ == '__main__':
    main()
