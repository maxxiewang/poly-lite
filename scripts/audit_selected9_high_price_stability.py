"""Offline high-price exposure audit; not a strategy replay."""

import argparse
import csv
import gzip
import hashlib
import json
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor
from datetime import date, datetime, timedelta
from itertools import groupby
from pathlib import Path
from zoneinfo import ZoneInfo

from audit_weather_price_tail_exit import write_csv
from backtest_weather_price_bands import degree
from download_polymarket_temperature_city_history import parse_time
from restore_weather_price_archives import metadata_error

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'output/weather/selected_9_high_price_stability'
CITIES = {49: 'qingdao', 51: 'karachi', 6: 'chongqing', 44: 'cape_town',
          33: 'houston', 29: 'atlanta', 26: 'toronto', 47: 'panama_city', 37: 'san_francisco'}
RECENT_END = date(2026, 11, 19)
THRESHOLDS = (90, 93, 94, 95, 96)
DURATIONS = (0, 5, 15, 30)
BANDS = ('all_high', 'below_98')
MAX_AGE = 300


def replay(histories, winner, start, close):
    changes = defaultdict(dict)
    for token, points in histories.items():
        ordered = sorted({point['t']: point['p'] for point in points
                          if start <= point['t'] < close and 0 <= point['p'] <= 1}.items())
        for index, (stamp, price) in enumerate(ordered):
            changes[stamp][token] = price
            expire = stamp + MAX_AGE + 1
            if expire < close and (index + 1 == len(ordered) or ordered[index + 1][0] > expire):
                changes[expire][token] = None
    timeline = sorted({start, close, *changes})
    prices, runs, pending = {}, {}, []
    confirmations, gap_seconds = {}, 0
    for stamp, stop in zip(timeline, timeline[1:]):
        for token, price in changes.get(stamp, {}).items():
            if price is None:
                prices.pop(token, None)
            else:
                prices[token] = price
        if len(prices) != len(histories):
            runs.clear()
            gap_seconds += stop - stamp
            continue
        active = {}
        for token, price in prices.items():
            if price < THRESHOLDS[0] / 100:
                continue
            for band in BANDS if price < .98 else BANDS[:1]:
                for threshold in THRESHOLDS:
                    if price < threshold / 100:
                        break
                    key = (token, threshold, band)
                    began = active[key] = runs.get(key, stamp)
                    for minutes in DURATIONS:
                        signal = max(stamp, began + minutes * 60)
                        if signal >= stop or (*key, minutes) in confirmations:
                            continue
                        record = dict(run_start_ts=began, signal_ts=signal, signal_price=price,
                                      gap_seconds_before_signal=gap_seconds)
                        confirmations[(*key, minutes)] = record
                        if token != winner:
                            pending.append((token, record))
        runs = active
        if pending:
            leader = max(prices, key=prices.get)
            still_pending = []
            for token, record in pending:
                if prices[leader] > prices[token]:
                    record.update(overtake_ts=max(stamp, record['signal_ts']), overtaking_token=leader,
                                  gap_seconds_before_overtake=gap_seconds-record['gap_seconds_before_signal'])
                else:
                    still_pending.append((token, record))
            pending = still_pending
    for record in confirmations.values():
        record['gap_seconds_after_signal'] = gap_seconds - record['gap_seconds_before_signal']
    return confirmations, gap_seconds


def recent_days(folder, slug, start):
    prefix = folder / f'polymarket_{slug}_temperature'
    manifest_file = Path(f'{prefix}_history_closed_time_full.manifest.json')
    markets_file = Path(f'{prefix}_markets_closed_time_full.csv')
    prices_file = Path(f'{prefix}_price_history_1m_closed_time_full.csv.gz')
    if not all(path.exists() for path in (manifest_file, markets_file, prices_file)):
        while start <= RECENT_END:
            yield start.isoformat(), [], {}, None, 'recent_archive_not_available'
            start += timedelta(days=1)
        return
    manifest = json.loads(manifest_file.read_text())
    assert manifest['fidelity_minutes'] == 1
    metadata = defaultdict(list)
    with markets_file.open(newline='') as handle:
        for row in csv.DictReader(handle):
            metadata[row['market_date']].append(row)
    requested = manifest['requested_market_date_range']
    day, end = date.fromisoformat(requested['start']), date.fromisoformat(requested['end'])
    if (day, end) != (start, RECENT_END):
        raise ValueError(f'Unexpected recent archive range: {manifest_file}')
    with gzip.open(prices_file, 'rt', newline='') as handle:
        groups = groupby(csv.DictReader(handle), key=lambda row: row['market_date'])
        group_day, points = next(groups, ('', ()))
        while day <= end:
            key = day.isoformat()
            histories = defaultdict(list)
            if group_day == key:
                for row in points:
                    histories[row['yes_token']].append(dict(t=int(row['timestamp']), p=float(row['price'])))
                group_day, points = next(groups, ('', ()))
            excluded = (None if key in metadata else 'invalid_actual_closed_time'
                        if key in manifest['events_missing_actual_closed_time'] else 'invalid_event_or_settlement'
                        if key in manifest['events_with_missing_or_invalid_history'] else 'no_settled_event_returned')
            yield key, metadata[key], histories, str(prices_file.relative_to(ROOT)), excluded
            day += timedelta(days=1)
        if group_day:
            raise ValueError(f'Unexpected or unsorted archive date: {group_day} in {prices_file}')


def archived_days(city_id):
    inventory = ROOT / f'output/weather/first_observed_price_bands_47_cities/cities/{city_id}.json'
    for item in json.loads(inventory.read_text())['audit']:
        path = ROOT / item['source']
        if not path.exists():
            yield item['market_date'], [], {}, item['source'], 'missing_archive_file'
            continue
        raw = path.read_bytes()
        if hashlib.sha256(raw).hexdigest() != item['sha256']:
            raise ValueError(f'Archive fingerprint changed: {path}')
        payload = json.loads(gzip.decompress(raw))
        assert payload['fidelity_minutes'] == 1
        yield item['market_date'], payload['metadata'], payload['histories'], item['source'], payload.get('exclusion')


def audit_day(city, day, metadata, histories, source, exclusion, scope):
    zone = ZoneInfo(city['timezone'])
    basic = dict(city_id=city['city_id'], city=city['city'], timezone=zone.key, market_date=day, scope=scope, source=source)
    audit = dict(basic, exclusion=exclusion or metadata_error(metadata))
    if audit['exclusion']:
        return audit, []
    titles = {row['yes_token']: row['bucket_title'] for row in metadata}
    units = {parsed[1] for title in titles.values() if (parsed := degree(title))}
    ranks = {token: degree(title, next(iter(units))) for token, title in titles.items()} if len(units) == 1 else {}
    if not ranks or not all(ranks.values()) or len(set(ranks.values())) != len(ranks):
        return dict(audit, exclusion='ambiguous_bucket_order'), []
    order = {token: index for index, token in enumerate(sorted(ranks, key=ranks.get))}
    winner = next(row['yes_token'] for row in metadata if row['is_winner'] == 'true')
    start, close = (parse_time(metadata[0][key]) for key in ('event_start_utc', 'event_closed_utc'))
    if not all(histories.get(token) for token in titles):
        return dict(audit, exclusion='missing_token_history'), []
    confirmations, gaps = replay({token: histories[token] for token in titles}, winner, start, close)
    audit.update(panel_gap_seconds=gaps, panel_fresh_seconds=close-start-gaps,
                 exclusion='no_fresh_panel' if gaps == close-start else None)
    rows = []
    for (token, threshold, band, minutes), record in confirmations.items():
        signal = datetime.fromtimestamp(record['signal_ts'], zone)
        elapsed = close - record['signal_ts']
        overtake = record.get('overtake_ts')
        rows.append(dict(basic, event_slug=metadata[0]['event_slug'], token=token, bucket=titles[token],
                         winner=titles[winner], loss=token != winner, winner_rank_delta=order[winner]-order[token],
                         threshold_cents=threshold, hold_minutes=minutes, price_band=band,
                         signal_local=signal.isoformat(), local_hour=signal.hour,
                         target_day_offset=(signal.date()-date.fromisoformat(day)).days,
                         closed_local=datetime.fromtimestamp(close, zone).isoformat(), seconds_to_close=elapsed,
                         close_bucket=next((label for boundary, label in [(1800, '<30m'), (3600, '30–60m'),
                                                                       (7200, '60–120m')] if elapsed < boundary), '120m+'),
                         overtaking_bucket=titles.get(record.get('overtaking_token')),
                         overtake_local=datetime.fromtimestamp(overtake, zone).isoformat() if overtake is not None else None,
                         overtake_seconds_to_close=close-overtake if overtake is not None else None, **record))
    return audit, rows


def summarize(rows):
    days = {(row['city_id'], row['market_date']) for row in rows}
    losses = [row for row in rows if row['loss']]
    losing_days = {(row['city_id'], row['market_date']) for row in losses}
    return dict(touches=len(rows), losses=len(losses), loss_rate=len(losses)/len(rows) if rows else None,
                touched_city_days=len(days), losing_city_days=len(losing_days),
                city_day_loss_rate=len(losing_days)/len(days) if days else None,
                adjacent_higher_losses=sum(row['winner_rank_delta'] == 1 for row in losses),
                signal_at_100=sum(row['signal_price'] == 1 for row in rows),
                lost_after_100=sum(row['signal_price'] == 1 for row in losses),
                already_behind_at_confirmation=sum(row.get('overtake_ts') == row.get('signal_ts')
                                                   for row in losses if row.get('overtake_ts') is not None),
                overtaken_in_final_60m=sum(0 < row['overtake_seconds_to_close'] <= 3600
                                          for row in losses if row.get('overtake_ts', 0) > row.get('signal_ts', 0)),
                overtaken_in_final_60m_without_prior_gap=sum(
                    0 < row['overtake_seconds_to_close'] <= 3600 and not row['gap_seconds_before_overtake']
                    for row in losses if row.get('overtake_ts', 0) > row.get('signal_ts', 0)))


def grouped(rows, fields):
    groups = defaultdict(list)
    for row in rows:
        groups[tuple(row[field] for field in fields)].append(row)
    return [dict(zip(fields, key), **summarize(members)) for key, members in sorted(groups.items())]


def table(summary, duration, band):
    return [f"| ≥{row['threshold_cents']}¢ | {row['hold_minutes']} | {row['losses']}/{row['touches']} "
            f"| {row['loss_rate']:.2%} | {row['losing_city_days']}/{row['touched_city_days']} "
            f"| {row['adjacent_higher_losses']} | {row['signal_at_100']} |"
            for row in summary if row['price_band'] == band and row['hold_minutes'] in duration]


def audit_city(job):
    city, slug, archived_only = job
    audits, rows, coverage = [], [], []
    seen = set()
    sources = [('archive', archived_days(city['city_id']))]
    if not archived_only:
        recent_start = date.fromisoformat(city['market_date_end']) + timedelta(days=1)
        sources.append(('recent', recent_days(OUT / 'recent', slug, recent_start)))
    for scope, source_days in sources:
        sample = []
        for day, metadata, histories, source, exclusion in source_days:
            if day in seen:
                raise ValueError(f'Duplicate city-day: {slug} {day}')
            seen.add(day)
            audit, signals = audit_day(city, day, metadata, histories, source, exclusion, scope)
            sample.append(audit)
            rows.extend(signals)
        valid = [row for row in sample if not row['exclusion']]
        coverage.append(dict(city=city['city'], timezone=city['timezone'],
                             scope=scope, start=min((row['market_date'] for row in sample), default=None),
                             end=max((row['market_date'] for row in sample), default=None),
                             days=len(sample), valid=len(valid), excluded=len(sample)-len(valid),
                             partial_panel_days=sum(row['panel_gap_seconds'] > 0 for row in valid),
                             november_10=next((row['exclusion'] or 'valid' for row in sample
                                               if row['market_date'] == '2026-11-10'), 'not_in_input')))
        audits.extend(sample)
    print(slug, len(seen), flush=True)
    return audits, rows, coverage


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--archived-only', action='store_true')
    parser.add_argument('--workers', type=int, default=4)
    args = parser.parse_args()
    roster = ROOT / 'output/weather/selected_18_cities_entry_1h_floor65/summary.json'
    cities = {row['city_id']: row for row in json.loads(roster.read_text())['cities']}
    audits, rows, coverage = [], [], []
    jobs = [(cities[city_id], slug, args.archived_only) for city_id, slug in CITIES.items()]
    with ProcessPoolExecutor(max_workers=args.workers) as executor:
        for city_audits, city_rows, city_coverage in executor.map(audit_city, jobs):
            audits.extend(city_audits)
            rows.extend(city_rows)
            coverage.extend(city_coverage)
    identity = ('city_id', 'market_date', 'token', 'threshold_cents', 'price_band', 'hold_minutes')
    keys = {tuple(row[field] for field in identity) for row in rows}
    assert len(keys) == len(rows)
    assert all(key[:-1] + (minutes,) in keys for key in keys for minutes in DURATIONS if minutes <= key[-1])
    fields = ('threshold_cents', 'hold_minutes', 'price_band')
    summary = grouped(rows, fields)
    OUT.mkdir(parents=True, exist_ok=True)
    for filename, data in [('coverage', coverage), ('daily_audit', audits), ('overall', summary),
                           ('city_summary', grouped(rows, ('city', *fields))),
                           ('period_summary', grouped(rows, ('scope', *fields))),
                           ('timing_summary', grouped(rows, ('target_day_offset', 'local_hour', *fields))),
                           ('close_summary', grouped(rows, ('close_bucket', *fields))),
                           ('loss_cases', [row for row in rows if row['loss']])]:
        write_csv(OUT / f'{filename}.csv', data)
    with gzip.open(OUT / 'signals.csv.gz', 'wt', newline='') as handle:
        writer = csv.DictWriter(handle, fieldnames=list(dict.fromkeys(key for row in rows for key in row)))
        writer.writeheader()
        writer.writerows(rows)
    header = '| 阈值 | 连续分钟 | 输档/触发档 | 翻盘率 | 输日/触发日 | 邻高档输单 | 100¢确认 |'
    separator = '|---:|---:|---:|---:|---:|---:|---:|'
    report = [
        '# 原9城：高价触达与站稳后翻盘审计', '',
        '全历史可观察样本描述性诊断，不是交易规则或未来胜率。按每城日每档每阈值每条件首次合格确认计数；早期触达若面板不完整，可以在后续新鲜面板计入，因此0分钟与旧审计不完全同口径。阈值和时长样本重叠，不相加。90¢为对照。',
        '各档使用1分钟归档显示价的最近有效点，全档面板须完整且各点陈旧≤300秒。从事件开盘到实际 closedTime（不含停盘瞬间）。',
        '5/15/30分钟要求期间每个价格更新与过期边界均未跌破阈值且全档持续新鲜；跌破或缺口重新计时。以确认时刻计，不回填到触达。未观测到的盘中跳动不在数据中。',
        '反超指确认时或之后首个新鲜面板上其他档显示价严格更高；确认时已落后单列。若中间有缺口，只能称首次观测。档位排序不等同于实际升温；closedTime 仅是归档定义的闭市边界，不代表最后一笔可成交报价时刻。',
        '下列第一表含100¢；第二表整个站稳区间均严格低于98¢。后者仍非历史卖一或成交判断。两个口径不可混用。',
        '', '## 不设显示价上限', '', header, separator, *table(summary, DURATIONS, 'all_high'),
        '', '## 全程低于98¢', '', header, separator, *table(summary, DURATIONS, 'below_98'),
        '', '## 覆盖与限制', '',
        '| 城市 | IANA | 来源 | 日期范围 | 有效/输入日 | 部分缺口日 | 11-10 |',
        '|---|---|---|---|---:|---:|---|',
        *(f"| {c['city']} | {c['timezone']} | {c['scope']} | {c['start']} 至 {c['end']} | {c['valid']}/{c['days']} | "
          f"{c['partial_panel_days']} | {c['november_10']} |" for c in coverage),
        '', '闭市时间、唯一赢家、价格缺口均校验；开盘左截断和中间缺口不等于没触发。'
        '有效日可能仍有部分缺口，排除原因和覆盖秒数见 daily_audit.csv。近期输入来自公开历史 API；未使用生产数据库。',
        '', '详见 city_summary.csv、period_summary.csv、close_summary.csv、timing_summary.csv、loss_cases.csv 和 signals.csv.gz。'
        '本专项无可成交收益，不是标准5分钟 checkpoint 回测；生产回放和前端注册未完成。',
        '', '复跑：python3 scripts/audit_selected9_high_price_stability.py；仅旧档加 --archived-only。'
        '近期下载用 download_polymarket_temperature_city_history.py（覆盖表 recent 日期、1分钟、--archive-suffix closed_time、输出至 recent/），再 gzip 价格 CSV。'
    ]
    (OUT / 'REPORT.md').write_text('\n'.join(report) + '\n')
    print(f'{len(audits)} city-days; {len(rows)} confirmations; invariants passed')


if __name__ == '__main__':
    main()
