"""Independent raw-price verification of the Qingdao fixed-stake exit study."""
import argparse
import csv
import gzip
import hashlib
import json
import math
from bisect import bisect_right
from collections import Counter, defaultdict
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

from download_polymarket_temperature_city_history import parse_time

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'output/weather/qingdao_tail_exit_92_96'


def read(name):
    with (OUT / name).open() as f:
        return list(csv.DictReader(f))


def near(a, b):
    assert math.isclose(float(a), b, rel_tol=0, abs_tol=1e-10), (a, b)


def main():
    summary = json.loads((OUT / 'summary.json').read_text())
    entries = summary['parameters']['entry_threshold_cents']
    rules_expected = len(entries) * len(summary['parameters']['stop_cents'])
    audit, rows = read('daily_audit.csv'), read('candidate_daily.csv')
    by_day = defaultdict(list)
    seen = set()
    for row in rows:
        key = row['market_date'], row['rule_id']
        assert key not in seen
        seen.add(key)
        by_day[key[0]].append(row)
    checked = 0
    for day in audit:
        raw = (ROOT / day['source']).read_bytes()
        assert hashlib.sha256(raw).hexdigest() == day['sha256']
        payload = json.loads(gzip.decompress(raw))
        start = parse_time(payload['event'].get('startDate') or payload['event'].get('creationDate'))
        close = parse_time(payload['event'].get('closedTime'))
        assert len(by_day[day['market_date']]) == rules_expected
        if day['exclusion']:
            assert all(r['status'] == 'excluded' and not r['stake_proxy_pnl_usd'] for r in by_day[day['market_date']])
            continue
        assert start < close
        if datetime.fromtimestamp(start, ZoneInfo('Asia/Shanghai')).date().isoformat() > day['market_date']:
            assert all(r['reason'] == 'event_start_after_target_day' for r in by_day[day['market_date']])
            continue
        points = {token: sorted({(p['t'], p['p']) for p in values if start <= p['t'] < close})
                  for token, values in payload['histories'].items()}
        times = {k: [p[0] for p in values] for k, values in points.items()}
        winner = next(m['yes_token'] for m in payload['metadata'] if m['is_winner'] == 'true')
        for q in entries:
            group = [r for r in by_day[day['market_date']] if int(r['threshold_cents']) == q]
            hits = sorted((t, k, p) for k, values in points.items() for t, p in values if p >= q / 100)
            if not hits:
                assert all(r['reason'] == 'no_observed_threshold' for r in group)
                continue
            t, token, price = hits[0]
            same = [h for h in hits if h[0] == t]
            if len(same) > 1:
                assert all(r['reason'] == 'ambiguous_first_threshold' for r in group)
                continue
            if price == 1:
                assert all(r['reason'] == 'first_observed_at_100_no_entry' for r in group)
                continue
            fresh = True
            for ts in times.values():
                i = bisect_right(ts, t) - 1
                fresh = fresh and i >= 0 and t - ts[i] <= 300
            for r in group:
                assert r['token'] == token
                near(r['entry_price'], price)
                near(r['entry_ts'], t)
                if not fresh:
                    assert r['reason'] == 'incomplete_or_stale_first_entry_panel' and not r['stake_proxy_pnl_usd']
                    continue
                stop = int(r['stop_cents']) if r['stop_cents'] else None
                hit = next(((when, p) for when, p in points[token] if when > t and p <= stop / 100), None) if stop else None
                until = hit[0] if hit else close
                stamps = [t] + [when for when in times[token] if t < when < until] + [until]
                missing = sum(max(0, b - a - 300) for a, b in zip(stamps, stamps[1:]))
                if stop:
                    near(r['monitor_gap_seconds'], missing)
                if stop and missing:
                    assert r['reason'] == 'held_token_monitoring_gap' and not r['stake_proxy_pnl_usd']
                    continue
                assert r['status'] == 'trade'
                exit_price = hit[1] if hit else int(token == winner)
                assert r['exit_kind'] == ('stop' if hit else 'settlement')
                near(r['exit_price'], exit_price)
                assert int(datetime.fromisoformat(r['exit_local']).timestamp()) == until
                near(r['hold_proxy_pnl_usd'], int(token == winner) / price - 1)
                near(r['stake_proxy_pnl_usd'], exit_price / price - 1)
                near(r['delta_vs_hold_usd'], (exit_price - int(token == winner)) / price)
                checked += 1
    rule_ids = {r['rule_id'] for r in rows}
    common = set.intersection(*[{r['market_date'] for r in rows if r['rule_id'] == key and r['status'] == 'trade'} for key in rule_ids])
    if 'previous_common_days' in summary:
        assert common == set(summary['all_policies_own_common_dates'])
        previous = json.loads((ROOT / 'output/weather/qingdao_tail_exit_92_96/summary.json').read_text())
        previous_dates = set(previous['common_dates'])
        assert len(previous_dates) == summary['previous_common_days']
        common &= previous_dates
        assert set(summary['dropped_previous_dates']) == previous_dates - common
    assert common == set(summary['common_dates'])
    assert len(common) == summary['common_days']
    assert len(audit) == summary['archived_days']
    assert len(rule_ids) == rules_expected
    for g in summary['grid']:
        values = [r for r in rows if r['rule_id'] == g['rule_id'] and r['market_date'] in common]
        assert len(values) == g['trades'] == len(common)
        total = math.fsum(float(r['stake_proxy_pnl_usd']) for r in values)
        near(g['total_stake_proxy_pnl_usd'], total)
        near(g['mean_stake_proxy_pnl_usd'], total / len(values))
        near(g['delta_vs_hold_usd'], math.fsum(float(r['delta_vs_hold_usd']) for r in values))
        assert g['stop_count'] == sum(r['exit_kind'] == 'stop' for r in values)
        near(g['saved_losing_stake_proxy_usd'], math.fsum(float(r['delta_vs_hold_usd']) for r in values if r['stopped_final_loser'] == 'True'))
        near(g['sacrificed_winning_stake_proxy_usd'], -math.fsum(float(r['delta_vs_hold_usd']) for r in values if r['stopped_final_winner'] == 'True'))
        assert g['stopped_final_winners'] == sum(r['stopped_final_winner'] == 'True' for r in values)
        assert g['stopped_final_losers'] == sum(r['stopped_final_loser'] == 'True' for r in values)
        ordered = sorted(values, key=lambda r: r['market_date'])
        balances = [0.0]
        for r in ordered:
            balances.append(balances[-1] + float(r['stake_proxy_pnl_usd']))
        near(g['max_cumulative_proxy_drawdown_usd'], max(a - b for i, a in enumerate(balances) for b in balances[i:]))
    pnl = [g['total_stake_proxy_pnl_usd'] for g in summary['grid']]
    assert pnl == sorted(pnl, reverse=True)
    assert summary['selected_rule'] == summary['grid'][0]
    selected = read('selected_daily.csv')
    nonempty = lambda row: {k: v for k, v in row.items() if v != ''}
    assert [nonempty(r) for r in selected] == [nonempty(r) for r in rows if r['rule_id'] == summary['selected_rule']['rule_id']]
    assert len(selected) == len(audit)
    near(summary['selected_own_observable_total_proxy_usd'], math.fsum(float(r['stake_proxy_pnl_usd']) for r in selected if r['status'] == 'trade'))
    assert len(read('stop_events.csv')) == sum(r['exit_kind'] == 'stop' for r in rows if r['market_date'] in common)
    result = dict(passed=True, files_sha256_checked=len(audit), candidate_rule_days=len(rows),
                  independent_trade_rows_checked=checked, rules=len(rule_ids), common_days=len(common),
                  selected_rule=summary['selected_rule']['rule_id'],
                  method='independent raw first crossing, first exit, timestamp gaps, fixed USD payout and CSV aggregation')
    (OUT / 'validation.json').write_text(json.dumps(result, ensure_ascii=False, indent=2) + '\n')
    print(json.dumps(result, ensure_ascii=False))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, default=OUT)
    OUT = parser.parse_args().output.resolve()
    main()
