"""Independently check exported first-touch/stop candidates against raw archives."""
import csv
import gzip
import hashlib
import json
from bisect import bisect_right
from collections import Counter, defaultdict
from pathlib import Path

from download_polymarket_temperature_city_history import parse_time

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'output/weather/qingdao_price_tail_exit_condition_audit'


def main():
    audit = list(csv.DictReader((OUT / 'daily_audit.csv').open()))
    candidates = list(csv.DictReader((OUT / 'entry_stop_candidates.csv').open()))
    summary = json.loads((OUT / 'summary.json').read_text())
    by_day = defaultdict(list)
    keys = set()
    for row in candidates:
        key = (row['market_date'], int(row['threshold_cents']))
        assert key not in keys
        keys.add(key)
        by_day[key[0]].append(row)
    checked = 0
    for day in audit:
        raw = (ROOT / day['source']).read_bytes()
        assert hashlib.sha256(raw).hexdigest() == day['sha256']
        if day['exclusion']:
            assert not by_day[day['market_date']]
            continue
        data = json.loads(gzip.decompress(raw))
        start = parse_time(data['event'].get('startDate') or data['event'].get('creationDate'))
        close = parse_time(data['event']['closedTime'])
        points = {token: sorted({(p['t'], p['p']) for p in values if start <= p['t'] < close})
                  for token, values in data['histories'].items()}
        assert len(by_day[day['market_date']]) == 10
        for row in by_day[day['market_date']]:
            q = int(row['threshold_cents'])
            hits = sorted((t, token, p) for token, values in points.items() for t, p in values if p >= q / 100)
            if not hits:
                assert row['status'] == 'no_observed_threshold'
                continue
            t = hits[0][0]
            first = [h for h in hits if h[0] == t]
            if len(first) > 1:
                assert row['status'] == 'ambiguous_first_threshold'
                continue
            _, token, price = first[0]
            assert float(row['entry_ts']) == t and row['token'] == token and float(row['entry_price']) == price
            assert row['status'] == ('first_observed_at_100_no_entry' if price == 1 else 'entry_candidate')
            fresh = True
            for values in points.values():
                ts = [p[0] for p in values]
                index = bisect_right(ts, t) - 1
                fresh = fresh and index >= 0 and t - ts[index] <= 300
            assert (row['first_touch_panel_fresh'] == 'True') == fresh
            for stop in (50, 60):
                hit = next(((when, p) for when, p in points[token] if when > t and p <= stop / 100), None)
                assert (row[f'stop_{stop}_observed'] == 'True') == bool(hit)
                if hit:
                    assert float(row[f'stop_{stop}_observed_price']) == hit[1]
                until = hit[0] if hit else close
                stamps = [t] + [when for when, _ in points[token] if t < when < until] + [until]
                missing = sum(max(0, b - a - 300) for a, b in zip(stamps, stamps[1:]))
                assert int(row[f'stop_{stop}_monitor_gap_seconds']) == missing
            checked += 1
    assert len(audit) == summary['archived_days'] == 176
    assert sum(int(a['source_price_points']) for a in audit) == summary['price_points']
    assert Counter(a['exclusion'] for a in audit if a['exclusion']) == summary['exclusions']
    for group in summary['grid']:
        rows = [r for r in candidates if int(r['threshold_cents']) == group['threshold_cents']]
        assert Counter(r['status'] for r in rows) == group['statuses']
        assert sum(r.get('strict_entry_eligible') == 'True' for r in rows) == group['strict_first_entry']
    result = dict(passed=True, source_files_sha256_checked=len(audit), candidate_rows=len(candidates),
                  first_entries_and_stop_paths_independently_checked=checked,
                  tests='raw first-crossing minima, fresh entry panels, stop observations and elapsed gap seconds')
    (OUT / 'validation.json').write_text(json.dumps(result, ensure_ascii=False, indent=2) + '\n')
    print(json.dumps(result, ensure_ascii=False))


if __name__ == '__main__':
    main()
