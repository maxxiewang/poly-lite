"""Full-sample risk summaries; checkpoint observations are never pooled as trades."""
from collections import Counter, defaultdict

from weather_upward_risk_replay import checkpoint_labels

FRESH = {'eligible', 'price_above_cap', 'price_below_floor', 'upper_open_bucket', 'nonpositive_price'}
UNKNOWN = {'missing_panel', 'stale_panel', 'excluded_day'}
SCOPES = ('all', 'high_85_to_cap', 'price_lt_70', 'price_70_to_80',
          'price_80_to_85', 'price_85_to_90', 'price_90_to_cap')
TIERS = {'priority': '优先观察', 'secondary': '次级观察',
         'not_selected': '暂不入选', 'evidence_insufficient': '证据不足'}


def in_scope(row, scope):
    if row['status'] != 'eligible':
        return False
    p = row['entry_price']
    return {'all': True, 'high_85_to_cap': p >= .85,
            'price_lt_70': p < .70, 'price_70_to_80': .70 <= p < .80,
            'price_80_to_85': .80 <= p < .85,
            'price_85_to_90': .85 <= p < .90,
            'price_90_to_cap': p >= .90}[scope]


def outcomes(rows):
    counts = Counter(r['outcome'] for r in rows)
    n = len(rows)
    return dict(eligible_entries=n, upward_count=counts['up'], same_count=counts['same'],
                downward_count=counts['down'], upward_rate=counts['up'] / n if n else None)


def day_counts(rows):
    complete = [r for r in rows if r['complete']]
    eligible = sum(r['eligible'] is True for r in complete)
    dangerous = sum(r['dangerous'] is True for r in complete)
    return dict(archived_days=len(rows), complete_window_days=len(complete),
                incomplete_window_days=len(rows) - len(complete), eligible_days=eligible,
                dangerous_days=dangerous, dangerous_day_rate=dangerous / eligible if eligible else None,
                known_no_entry_days=sum(r['eligible'] is False for r in complete),
                observed_eligible_days=sum(r['observed_eligible'] for r in rows),
                observed_dangerous_days=sum(r['observed_danger'] for r in rows),
                incomplete_with_observed_eligible=sum(not r['complete'] and r['observed_eligible'] for r in rows),
                incomplete_with_observed_danger=sum(not r['complete'] and r['observed_danger'] for r in rows))


def summarize_city(city, rows, audits, *, price_cap=.92, price_floor=0.0, min_window_days=60,
                   min_checkpoint_entries=30, min_coverage=.8,
                   priority_risk=.05, secondary_risk=.1):
    labels = checkpoint_labels()
    dates = sorted(a['market_date'] for a in audits)
    if not dates or len(dates) != len(set(dates)):
        raise ValueError('Missing or duplicate market-day audits')
    by_day, by_time = defaultdict(dict), defaultdict(list)
    for row in rows:
        day, time = row['market_date'], row['checkpoint_local']
        if row['city_id'] != city['id'] or day not in dates or time in by_day[day]:
            raise ValueError('Invalid/duplicate city-day-checkpoint row')
        if row['status'] not in FRESH | UNKNOWN | {'closed', 'not_open'}:
            raise ValueError('Unknown checkpoint status')
        if row['status'] == 'eligible':
            if not (0 < row['entry_price'] <= price_cap and row['entry_price'] >= price_floor) or row['outcome'] not in ('up', 'same', 'down'):
                raise ValueError('Invalid eligible observation')
            if row['final_winner_is_higher'] != (row['outcome'] == 'up'):
                raise ValueError('Outcome direction mismatch')
        by_day[day][time] = row
        by_time[time].append(row)
    if set(by_day) != set(dates) or any(set(r) != set(labels) for r in by_day.values()):
        raise ValueError('Missing or extra checkpoint rows')
    identity = dict(city_id=city['id'], city=city['name_cn'], timezone=city['timezone'])
    grid = []
    for time in labels:
        rs = by_time[time]
        fresh = sum(r['status'] in FRESH for r in rs)
        grid.append(dict(**identity, checkpoint_local=time, archived_days=len(rs),
                         fresh_panel_days=fresh, coverage=fresh / len(rs),
                         status_counts=dict(Counter(r['status'] for r in rs)),
                         **outcomes([r for r in rs if in_scope(r, 'all')]),
                         price_bands=[dict(scope=s, **outcomes([r for r in rs if in_scope(r, s)]))
                                      for s in SCOPES if s != 'all']))
    grid_by_time = {r['checkpoint_local']: r for r in grid}
    windows, daily, monthly = [], [], []
    for start_hour in range(10, 18):
        start, end = f'{start_hour:02d}:00', f'{start_hour + 2:02d}:00'
        times = [t for t in labels if start <= t <= end]
        base = dict(**identity, window_start=start, window_end=end,
                    layer='standard' if end <= '17:00' else 'late_extension')
        for scope in SCOPES:
            dr = []
            for day in dates:
                rs = [by_day[day][t] for t in times]
                complete = not any(r['status'] in UNKNOWN for r in rs)
                candidates = [r for r in rs if in_scope(r, scope)]
                eligible = bool(candidates)
                danger = any(r['outcome'] == 'up' for r in candidates)
                dr.append(dict(**base, scope=scope, market_date=day, complete=complete,
                               observed_eligible=eligible, observed_danger=danger,
                               eligible=eligible if complete else None,
                               dangerous=danger if complete and eligible else None))
            daily.extend(dr)
            cells = [grid_by_time[t] if scope == 'all' else
                     next(b for b in grid_by_time[t]['price_bands'] if b['scope'] == scope) for t in times]
            counts = day_counts(dr)
            min_n = min(c['eligible_entries'] for c in cells)
            min_cov = min(grid_by_time[t]['coverage'] for t in times)
            rates = [c['upward_rate'] for c in cells if c['upward_rate'] is not None]
            reasons = []
            if counts['eligible_days'] < min_window_days:
                reasons.append('fewer_than_minimum_complete_eligible_days')
            if min_n < min_checkpoint_entries:
                reasons.append('checkpoint_sample_below_minimum')
            if min_cov < min_coverage:
                reasons.append('fresh_panel_coverage_below_minimum')
            rate = counts['dangerous_day_rate']
            tier = ('evidence_insufficient' if reasons else 'priority' if rate <= priority_risk
                    else 'secondary' if rate <= secondary_risk else 'not_selected')
            windows.append(dict(**base, scope=scope, **counts, min_checkpoint_entries=min_n,
                                min_checkpoint_coverage=min_cov,
                                worst_checkpoint_upward_rate=max(rates) if rates else None,
                                tier=tier, insufficient_reasons=reasons))
            for month in sorted({d[:7] for d in dates}):
                monthly.append(dict(**base, scope=scope, month=month,
                                    **day_counts([r for r in dr if r['market_date'].startswith(month)])))
    return dict(city=city, market_date_range=dict(start=dates[0], end=dates[-1]),
                archived_days=len(audits), price_points=sum(a['price_points'] for a in audits),
                exclusion_counts=dict(Counter(a['exclusion'] for a in audits if a['exclusion'])),
                checkpoint_grid=grid, windows=windows, window_daily=daily, monthly_windows=monthly)
