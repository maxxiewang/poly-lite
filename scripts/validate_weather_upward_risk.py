#!/usr/bin/env python3
"""Independently reconcile checkpoint/window CSVs and raw sampled city days."""
import argparse
from collections import Counter, defaultdict
import csv
from datetime import datetime
import gzip
import hashlib
import json
import math
from pathlib import Path
import re
from zoneinfo import ZoneInfo

from test_weather_upward_risk import naive_replay_oracle

ROOT = Path(__file__).resolve().parents[1]
DEFAULT = ROOT / 'output/weather/upward_risk_92_47_cities'
LABELS = [f'{i // 60:02d}:{i % 60:02d}' for i in range(600, 1141, 5)]
FRESH = {'eligible', 'price_above_cap', 'price_below_floor', 'upper_open_bucket', 'nonpositive_price'}
UNKNOWN = {'missing_panel', 'stale_panel', 'excluded_day'}


def csv_rows(path):
    with gzip.open(path, 'rt', newline='') as f:
        rows = []
        for raw in csv.DictReader(f):
            r = {}
            for k, v in raw.items():
                if v == '':
                    r[k] = None
                elif k in ('complete', 'observed_eligible', 'observed_danger', 'eligible', 'dangerous', 'final_winner_is_higher'):
                    assert v in ('True', 'False'), (k, v)
                    r[k] = v == 'True'
                elif k == 'city_id':
                    r[k] = int(v)
                elif k in ('entry_price', 'oldest_price_age_seconds'):
                    r[k] = float(v)
                else:
                    r[k] = v
            rows.append(r)
        return rows


def matched(r, scope):
    if r['status'] != 'eligible':
        return False
    price = r['entry_price']
    if scope == 'all':
        return True
    if scope == 'high_85_to_cap':
        return price >= .85
    if scope == 'price_lt_70':
        return price < .7
    bounds = {'price_70_to_80': (.7, .8), 'price_80_to_85': (.8, .85),
              'price_85_to_90': (.85, .9), 'price_90_to_cap': (.9, 1.01)}
    lo, hi = bounds[scope]
    return lo <= price < hi


def rate_equal(got, k, n):
    assert got is None if n == 0 else got is not None and math.isclose(got, k / n, abs_tol=1e-12)


def lower(title):
    return float(re.match(r'\s*(-?\d+(?:\.\d+)?)', title.replace('−', '-').replace('–', '-'))[1])


def validate(output):
    summary = json.loads((output / 'summary.json').read_text())
    params, gates = summary['parameters'], summary['screening_thresholds']
    cap = params['price_cap']
    floor = params.get('price_floor', 0)
    assert math.isfinite(floor) and math.isfinite(cap) and 0 <= floor <= cap < 1
    total_rows = total_days = total_points = total_windows = 0
    samples, all_exclusions = [], Counter()
    for c in summary['cities']:
        city = c['city']
        folder = output / 'cities' / str(city['id'])
        for name, field in [('checkpoints.csv.gz', 'checkpoint_sha256'), ('window_days.csv.gz', 'window_days_sha256')]:
            assert hashlib.sha256((folder / name).read_bytes()).hexdigest() == c[field], (city, name, 'checksum')
        audits = json.loads((folder / 'audit.json').read_text())['audits']
        dates = {a['market_date'] for a in audits}
        assert len(dates) == len(audits) == c['archived_days']
        rows = csv_rows(folder / 'checkpoints.csv.gz')
        by_day, by_time = defaultdict(dict), defaultdict(list)
        for r in rows:
            day, time = r['market_date'], r['checkpoint_local']
            assert r['city_id'] == city['id'] and r['timezone'] == city['timezone']
            assert day in dates and time in LABELS and time not in by_day[day]
            stamp = datetime.fromisoformat(r['checkpoint_utc']).astimezone(ZoneInfo(city['timezone']))
            assert stamp.date().isoformat() == day and stamp.strftime('%H:%M') == time
            assert r['status'] in FRESH | UNKNOWN | {'closed', 'not_open'}
            if r['status'] == 'eligible':
                assert 0 < r['entry_price'] and floor <= r['entry_price'] <= cap
                assert not re.search(r'or\s+(higher|above)\s*$', r['entry_bucket'], re.I)
                delta = lower(r['winning_bucket']) - lower(r['entry_bucket'])
                assert r['outcome'] == ('up' if delta > 0 else 'down' if delta < 0 else 'same')
                assert r['final_winner_is_higher'] == (delta > 0)
            else:
                assert r['outcome'] is None and r['final_winner_is_higher'] is None
            if r['status'] in FRESH:
                assert 0 <= r['oldest_price_age_seconds'] <= params['max_staleness_seconds']
                upper = bool(re.search(r'or\s+(higher|above)\s*$', r['entry_bucket'], re.I))
                if r['status'] == 'upper_open_bucket':
                    assert upper
                else:
                    assert not upper  # The true upper-open favourite is excluded before price checks.
                if r['status'] == 'price_below_floor':
                    assert 0 < r['entry_price'] < floor
                elif r['status'] == 'price_above_cap':
                    assert r['entry_price'] > cap
                elif r['status'] == 'nonpositive_price':
                    assert r['entry_price'] == 0
            by_day[day][time] = r
            by_time[time].append(r)
        assert len(rows) == len(audits) * 109 == c['checkpoint_observations']
        assert set(by_day) == dates and all(set(rs) == set(LABELS) for rs in by_day.values())
        for g in c['checkpoint_grid']:
            rs = by_time[g['checkpoint_local']]
            fresh = sum(r['status'] in FRESH for r in rs)
            assert g['archived_days'] == len(rs) and g['fresh_panel_days'] == fresh
            assert g['status_counts'] == dict(Counter(r['status'] for r in rs))
            rate_equal(g['coverage'], fresh, len(rs))
            for scope, cell in [('all', g)] + [(b['scope'], b) for b in g['price_bands']]:
                entries = [r for r in rs if matched(r, scope)]
                counts = Counter(r['outcome'] for r in entries)
                assert cell['eligible_entries'] == len(entries)
                assert cell['upward_count'] == counts['up'] and cell['downward_count'] == counts['down'] and cell['same_count'] == counts['same']
                rate_equal(cell['upward_rate'], counts['up'], len(entries))
        wd = csv_rows(folder / 'window_days.csv.gz')
        seen, groups = set(), defaultdict(list)
        for d in wd:
            key = (d['market_date'], d['window_start'], d['scope'])
            assert key not in seen and d['city_id'] == city['id']
            seen.add(key)
            rs = [r for t, r in by_day[d['market_date']].items() if d['window_start'] <= t <= d['window_end']]
            assert len(rs) == 25
            complete = all(r['status'] not in UNKNOWN for r in rs)
            selected = [r for r in rs if matched(r, d['scope'])]
            observed_eligible = bool(selected)
            observed_danger = any(r['outcome'] == 'up' for r in selected)
            assert (d['complete'], d['observed_eligible'], d['observed_danger']) == (complete, observed_eligible, observed_danger)
            assert d['eligible'] == (observed_eligible if complete else None)
            assert d['dangerous'] == (observed_danger if complete and observed_eligible else None)
            groups[(d['window_start'], d['scope'])].append(d)
        assert len(wd) == len(dates) * 56
        assert len(groups) == len(c['windows']) == 56
        for w in c['windows']:
            ds = groups[(w['window_start'], w['scope'])]
            n = sum(d['eligible'] is True for d in ds)
            k = sum(d['dangerous'] is True for d in ds)
            complete = sum(d['complete'] for d in ds)
            assert w['archived_days'] == len(ds) == len(dates)
            assert (w['eligible_days'], w['dangerous_days'], w['complete_window_days'], w['incomplete_window_days']) == (n, k, complete, len(ds) - complete)
            assert w['known_no_entry_days'] == sum(d['eligible'] is False for d in ds)
            for field, pred in [('observed_eligible_days', lambda d: d['observed_eligible']),
                                ('observed_dangerous_days', lambda d: d['observed_danger']),
                                ('incomplete_with_observed_eligible', lambda d: not d['complete'] and d['observed_eligible']),
                                ('incomplete_with_observed_danger', lambda d: not d['complete'] and d['observed_danger'])]:
                assert w[field] == sum(pred(d) for d in ds)
            times = [t for t in LABELS if w['window_start'] <= t <= w['window_end']]
            minimum_entries = min(sum(matched(r, w['scope']) for r in by_time[t]) for t in times)
            minimum_coverage = min(sum(r['status'] in FRESH for r in by_time[t]) / len(dates) for t in times)
            assert w['min_checkpoint_entries'] == minimum_entries
            assert math.isclose(w['min_checkpoint_coverage'], minimum_coverage)
            rate_equal(w['dangerous_day_rate'], k, n)
            insufficient = (n < gates['min_window_days'] or minimum_entries < gates['min_checkpoint_entries']
                            or minimum_coverage < gates['min_coverage'])
            expected_tier = ('evidence_insufficient' if insufficient else 'priority' if k / n <= gates['priority_risk']
                             else 'secondary' if k / n <= gates['secondary_risk'] else 'not_selected')
            assert w['tier'] == expected_tier
        for m in c['monthly_windows']:
            ds = [d for d in groups[(m['window_start'], m['scope'])] if d['market_date'].startswith(m['month'])]
            n, k = sum(d['eligible'] is True for d in ds), sum(d['dangerous'] is True for d in ds)
            assert (m['archived_days'], m['eligible_days'], m['dangerous_days']) == (len(ds), n, k)
            rate_equal(m['dangerous_day_rate'], k, n)
        source_dates = defaultdict(set)
        for a in audits:
            path = ROOT / a['source']
            assert hashlib.sha256(path.read_bytes()).hexdigest() == a['sha256'], str(path)
            source_dates[path.parent].add(a['market_date'])
            assert a['status_counts'] == dict(Counter(r['status'] for r in by_day[a['market_date']].values()))
        if not summary['partial']:
            for parent, ds in source_dates.items():
                assert {p.name.removesuffix('.json.gz') for p in parent.glob('*.json.gz')} == ds
        valid = [a for a in audits if not a['exclusion']]
        if valid:
            usable = [a for a in valid if any(r['status'] == 'eligible' for r in by_day[a['market_date']].values())] or valid
            chosen = sorted(usable, key=lambda a: a['market_date'])[len(usable) // 2]
            payload = json.loads(gzip.decompress((ROOT / chosen['source']).read_bytes()))
            expected = naive_replay_oracle(payload, city, chosen['market_date'], cap,
                                           params['max_staleness_seconds'], price_floor=floor)
            for want in expected:
                got = by_day[chosen['market_date']][want['checkpoint_local']]
                for field, value in want.items():
                    assert got[field] == value, (city['name_cn'], chosen['market_date'], field, got[field], value)
            samples.append(dict(city_id=city['id'], market_date=chosen['market_date'], checkpoints=len(expected), source_sha256=chosen['sha256']))
        all_exclusions.update(c['exclusion_counts'])
        assert c['price_points'] == sum(a['price_points'] for a in audits)
        total_rows += len(rows)
        total_days += len(dates)
        total_points += c['price_points']
        total_windows += len(c['windows'])
        print(f"VERIFIED {city['id']} {city['name_cn']} days={len(dates)} windows={len(c['windows'])}", flush=True)
    assert total_rows == summary['checkpoint_observations']
    assert total_days == summary['archived_city_days'] and total_points == summary['price_points']
    assert len(summary['cities']) == summary['city_count']
    assert dict(all_exclusions) == summary['exclusion_counts']
    candidates = json.loads((output / 'candidate_cities.json').read_text())
    for name, scope in [('main', 'all'), ('restricted_85_to_cap', 'high_85_to_cap')]:
        expected = {(w['city_id'], w['window_start']) for c in summary['cities'] for w in c['windows']
                    if w['scope'] == scope and w['tier'] in ('priority', 'secondary')}
        assert {(w['city_id'], w['window_start']) for w in candidates[name]} == expected
    result = dict(passed=True, partial=summary['partial'], cities=summary['city_count'],
                  archived_city_days=total_days, source_sha256_files_verified=total_days,
                  price_points=total_points, checkpoint_observations=total_rows,
                  city_window_scope_groups=total_windows, independently_replayed_samples=samples)
    (output / 'validation.json').write_text(json.dumps(result, ensure_ascii=False, indent=2) + '\n')
    return result


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--output', type=Path, default=DEFAULT)
    args = p.parse_args()
    result = validate(args.output)
    print(json.dumps({k: v for k, v in result.items() if k != 'independently_replayed_samples'}, ensure_ascii=False))


if __name__ == '__main__':
    main()
