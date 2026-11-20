"""Track observed drawdown episodes after each bucket first reaches 96 cents."""

import argparse
import json
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor
from datetime import date, datetime, timedelta
from statistics import median
from zoneinfo import ZoneInfo

from audit_selected9_high_price_stability import (
    CITIES, MAX_AGE, OUT, ROOT, archived_days, metadata_error, parse_time, recent_days, write_csv,
)

CITY_IDS = (49, 6, 44, 33, 29, 47, 37)
COMPARISON_IDS = (36, 20, 18, 51, 26)
COMPARISON_SLUGS = {36: 'los_angeles', 20: 'milan', 18: 'warsaw'}
THRESHOLD = .96
RESULT = OUT / 'selected7_after96_drawdowns'
LEVELS = (90, 80, 70, 60, 50, 40)


def trace(points, touch_at, touch_price, close):
    after = sorted({point['t']: point['p'] for point in points
                    if touch_at < point['t'] < close and 0 <= point['p'] <= 1}.items())
    episodes = []
    active = None
    previous_ts = touch_at
    gaps = 0
    for stamp, price in after:
        gap = stamp - previous_ts > MAX_AGE
        gaps += gap
        if price < THRESHOLD:
            if active is None:
                active = dict(start_ts=stamp, low_ts=stamp, minimum=price, starts_after_gap=gap,
                              contains_gap=gap, recover_ts=None)
                episodes.append(active)
            elif price < active['minimum']:
                active.update(low_ts=stamp, minimum=price)
        elif active is not None:
            active['recover_ts'] = stamp
        if active is not None:
            active['contains_gap'] |= gap
        if price >= THRESHOLD:
            active = None
        previous_ts = stamp
    low_ts, low = min(after, key=lambda point: point[1], default=(None, None))
    return dict(post_touch_points=len(after), min_after=low, min_after_ts=low_ts,
                min_including_touch=min(touch_price, low) if low is not None else touch_price,
                drop_from_touch_cents=(touch_price - min(touch_price, low))*100 if low is not None else None,
                below96_episodes=len(episodes), below96_with_fresh_transition=sum(not row['starts_after_gap'] for row in episodes),
                episodes_recovered=sum(row['recover_ts'] is not None for row in episodes),
                gaps_between_points=gaps, tail_gap=close-1-previous_ts > MAX_AGE), episodes


def first_fresh_touches(histories, start, close):
    updates = defaultdict(dict)
    for token, points in histories.items():
        for point in points:
            if start <= point['t'] < close and 0 <= point['p'] <= 1:
                updates[point['t']][token] = point['p']
    latest, touches = {}, {}
    has_fresh_panel = False
    for stamp, changes in sorted(updates.items()):
        latest.update((token, (stamp, price)) for token, price in changes.items())
        if len(latest) != len(histories) or any(stamp - last > MAX_AGE for last, _ in latest.values()):
            continue
        has_fresh_panel = True
        for token, (_, price) in latest.items():
            if price >= THRESHOLD:
                touches.setdefault(token, (stamp, price))
    return touches, has_fresh_panel


def audit_city(city_id):
    slug = CITIES[city_id] if city_id in CITIES else COMPARISON_SLUGS[city_id]
    matched, episodes, coverage = [], [], []
    roster = json.loads((ROOT/'output/weather/selected_18_cities_entry_1h_floor65/summary.json').read_text())
    city = next(row for row in roster['cities'] if row['city_id'] == city_id)
    zone = ZoneInfo(city['timezone'])
    recent_start = date.fromisoformat(city['market_date_end']) + timedelta(days=1)
    archives = [('archive', archived_days(city_id))]
    if city_id in CITIES:
        archives.append(('recent', recent_days(OUT/'recent', slug, recent_start)))

    def local(stamp):
        return datetime.fromtimestamp(stamp, zone).isoformat() if stamp is not None else None

    for scope, archive in archives:
        for day, metadata, histories, source, exclusion in archive:
            audit = dict(city_id=city_id, city=city['city'], timezone=zone.key, market_date=day, scope=scope,
                         source=source, exclusion=exclusion or metadata_error(metadata), touches=0)
            coverage.append(audit)
            if audit['exclusion']:
                continue
            start = parse_time(metadata[0]['event_start_utc'])
            close = parse_time(metadata[0]['event_closed_utc'])
            tokens = {row['yes_token']: row for row in metadata}
            if not all(histories.get(token) for token in tokens):
                audit['exclusion'] = 'missing_token_history'
                continue
            touches, has_panel = first_fresh_touches({token: histories[token] for token in tokens}, start, close)
            audit.update(touches=len(touches), exclusion=None if has_panel else 'no_fresh_panel')
            for token, (stamp, price) in touches.items():
                replay, drops = trace(histories[token], stamp, price, close)
                picked = tokens[token]
                record = dict(city_id=city_id, city=city['city'], timezone=zone.key, market_date=day, scope=scope,
                              event_slug=picked['event_slug'], token=token, bucket=picked['bucket_title'],
                              loss=picked['is_winner'] != 'true', signal_local=local(stamp), signal_price=price, source=source)
                matched.append(dict(record, **replay, min_after_local=local(replay['min_after_ts']), closed_local=local(close)))
                for index, drop in enumerate(drops, 1):
                    episodes.append(dict(record, episode=index, **drop, start_local=local(drop['start_ts']),
                                         low_local=local(drop['low_ts']), recovery_local=local(drop['recover_ts'])))
    assert len(matched) == sum(row['touches'] for row in coverage)
    return matched, episodes, coverage


def summarize(buckets, episodes, coverage, label):
    dips = [row for row in buckets if row['below96_episodes']]
    lows = [row['min_after'] for row in buckets if row['min_after'] is not None]
    return dict(city=label, start=min(row['market_date'] for row in coverage),
                end=max(row['market_date'] for row in coverage),
                days=len(coverage), excluded=sum(bool(row['exclusion']) for row in coverage),
                buckets=len(buckets), with_followup=len(lows), dipping_buckets=len(dips),
                bucket_dip_rate=len(dips)/len(lows) if lows else None, episodes=len(episodes),
                episodes_fresh=sum(not row['starts_after_gap'] for row in episodes),
                episodes_after_gap=sum(row['starts_after_gap'] for row in episodes),
                recovered=sum(row['recover_ts'] is not None for row in episodes),
                repeat_dip_buckets=sum(row['below96_episodes'] > 1 for row in dips),
                min_after=min(lows, default=None), median_dipping_low=median(row['min_after'] for row in dips) if dips else None,
                **{f'buckets_below_{cents}': sum(price < cents/100 for price in lows) for cents in (95, 93, 90, 80, 65)},
                **{f'buckets_at_or_below_{cents}': sum(price <= cents/100 for price in lows) for cents in LEVELS},
                **{f'episodes_at_or_below_{cents}': sum(row['minimum'] <= cents/100 for row in episodes) for cents in LEVELS},
                buckets_at_zero=sum(price == 0 for price in lows),
                settled_loser_buckets=sum(row['loss'] for row in buckets),
                gaps_between_points=sum(row['gaps_between_points'] > 0 for row in buckets),
                tail_gap_buckets=sum(row['tail_gap'] for row in buckets))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--workers', type=int, default=4)
    parser.add_argument('--include-comparison', action='store_true')
    args = parser.parse_args()
    city_ids = CITY_IDS + COMPARISON_IDS if args.include_comparison else CITY_IDS
    with ProcessPoolExecutor(max_workers=args.workers) as executor:
        outcomes = list(executor.map(audit_city, city_ids))
    buckets = [row for matches, _, _ in outcomes for row in matches]
    episodes = [row for _, drops, _ in outcomes for row in drops]
    coverage = [row for _, _, audits in outcomes for row in audits]
    assert len({(row['city_id'], row['market_date'], row['token']) for row in buckets}) == len(buckets)
    assert sum(row['below96_episodes'] for row in buckets) == len(episodes)
    summary = [summarize(matches, drops, audits, audits[0]['city']) for matches, drops, audits in outcomes]
    summary.append(summarize(buckets, episodes, coverage, '合计'))
    output = OUT/'selected12_after96_drawdowns' if args.include_comparison else RESULT
    output.mkdir(parents=True, exist_ok=True)
    write_csv(output/'city_summary.csv', summary)
    write_csv(output/'bucket_paths.csv', buckets)
    write_csv(output/'episodes.csv', episodes)
    write_csv(output/'daily_coverage.csv', coverage)
    report = [f'# {len(city_ids)}城：触达96¢后的实际归档回落', '',
              '每城每日每档只取首个全档面板完整、价格点最多陈旧300秒且本档≥96¢的观测。此处不是生产入场回放，不套65¢底线。',
              '之后只追该档实际归档价格点，至实际 closedTime（不含）。一段连续低于96¢的观察记一次；回到96¢或以上才可开始下一次。'
              '相邻观测隔超过300秒的首次跌破单列；两个低点间有缺口不臆造新回落。最低价不加入结算值，0只在归档真有0时才统计。',
              '90/80/70/60/50/40¢均含触线。同一档每列最多一次，分母为触达96¢的档；没有后续价格的档单列。'
              '收盘前缺少记录及中间缺口都可能隐藏更低价格或更多回落；这是历史价格代理，不是可成交价格。', '',
              '「最终结算归零」指触达96¢的档最终不是唯一赢家，分母仍为全体触达档。'
              '它按市场结算结果计算，不要求关盘前的归档价格出现0¢。', '',
              '| 城市 | 归档日期范围 | 剔除/输入日 | 触达档 | 有后续点 | '
              + ' | '.join(f'≤{level}¢' for level in LEVELS) + ' | 最终结算归零 |',
              '|---|---|' + '---:|' * (4 + len(LEVELS))]
    for row in summary:
        counts = [row[f'buckets_at_or_below_{level}'] for level in LEVELS]
        counts.append(row['settled_loser_buckets'])
        cells = [f"{count}（{count/row['buckets']:.1%}）" if row['buckets'] else '—' for count in counts]
        report.append(f"|{row['city']}|{row['start']} 至 {row['end']}|{row['excluded']}/{row['days']}|"
                      f"{row['buckets']}|{row['with_followup']}|{'|'.join(cells)}|")
    option = ' --include-comparison' if args.include_comparison else ''
    report += ['', f"关盘前实际归档价格等于0¢的有 {summary[-1]['buckets_at_zero']} 档，与最终结算归零是两个不同指标。",
               '', '仅使用现有本地1分钟归档。各城时区和排除原因见 daily_coverage.csv；'
               '逐档最低价在 bucket_paths.csv，每次回落和恢复在 episodes.csv，各线回落段数在 city_summary.csv。'
               '仅历史价格风险审计，非标准 checkpoint 回测；没有可成交收益或前端注册。', '',
               f'复跑：python3 scripts/audit_selected7_after96_drawdowns.py{option}。']
    (output/'REPORT.md').write_text('\n'.join(report) + '\n')
    print(f'{len(buckets)} buckets; {len(episodes)} observed drawdown episodes')


if __name__ == '__main__':
    main()
