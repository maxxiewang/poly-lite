#!/usr/bin/env python3
"""Offline ablation of the EXISTING historical proxy, not production fill replay.

No strategy parameters are searched. Compare 10--13m/65c + 14--15m/60c,
early legs only, and final leg only. All proxy buys settle; no reversal sells.
"""
import argparse
import hashlib
import json
from collections import Counter, defaultdict
from datetime import datetime
from pathlib import Path

import backtest_polymarket_crypto_15m_final_minute_rearm_replacement as rearm
import backtest_polymarket_crypto_15m_final_minute_replacement as replacement
import backtest_polymarket_crypto_15m_threshold_grid as fixed


def dt(value):
    return datetime.fromisoformat(value.replace('Z', '+00:00'))


def metrics(rows, days):
    by_market = defaultdict(float)
    spend = net = 0.0
    for row in rows:
        # Normalize each BUY to $1 notional, excluding fee, for equal-ticket comparison.
        pnl = float(row['net_pnl_cents']) / float(row['threshold_cents'])
        net += pnl
        spend += 1
        by_market[row['window_end_utc']] += pnl
    equity = peak = drawdown = 0.0
    for end in sorted(by_market):
        equity += by_market[end]
        peak = max(peak, equity)
        drawdown = max(drawdown, peak - equity)
    count = len(rows)
    return dict(signals=count, signals_per_day=count / days,
                win_rate=sum(r['won'] == 'true' for r in rows) / count if count else None,
                net_usd=net, net_usd_per_day=net / days,
                buy_notional_usd=spend, net_per_buy_dollar=net / spend if spend else None,
                settlement_max_drawdown_usd=drawdown,
                one_share_net_usd=sum(float(r['net_pnl_cents']) / 100 for r in rows),
                observed_above_cap=sum(float(r['observed_trigger_price_cents']) > int(r['threshold_cents']) + 1e-8 for r in rows))


def analyze(data_dir, age, ledger_file):
    paths = fixed.input_paths(data_dir, 60)
    meta = json.loads(paths[2].read_text(encoding='utf-8'))
    start, end = (dt(meta['window'][k]) for k in ('start_utc', 'end_utc'))
    midpoint = start + (end - start) / 2
    source_events = [r for r in fixed.read_rows(paths[0]) if r['asset'] == 'BTC']
    events = sorted([r for r in source_events if dt(r['window_start_utc']) >= start and dt(r['window_end_utc']) <= end], key=lambda r: r['window_start_utc'])
    assert len({r['event_slug'] for r in events}) == len(events)
    histories = fixed.load_histories(paths[1], {'BTC'})
    groups = defaultdict(list)
    statuses = Counter()
    cohorts = defaultdict(list)
    paired = Counter()
    for event in events:
        entries = replacement.selected_entries(rearm.strategy_entries(event, histories, 65, 60, age))
        early = [r for r in entries if r['leg'].startswith('checkpoint')]
        final = [r for r in entries if r['leg'] == 'final_rearm_14_15m']
        decision = rearm.rearm_final_touch(event, histories, 60, age)
        statuses[decision['status']] += 1
        assert len(final) <= 1
        if final:
            assert final[0]['selected_outcome'] == decision['selected_outcome']
            assert final[0]['signal_time_utc'] == decision['signal_time_utc']
            preceding = [r for r in early if dt(r['signal_time_utc']) < dt(final[0]['signal_time_utc'])]
            if preceding:
                last = max(preceding, key=lambda r: r['signal_time_utc'])
                paired['with_preceding_early'] += 1
                paired['opposite_to_latest_early'] += last['selected_outcome'] != final[0]['selected_outcome']
                paired['final_wins_with_preceding_early'] += final[0]['won'] == 'true'
        cohorts['early_with_final' if final else 'early_without_final'].extend(early)
        for strategy, selected in [('combined_hold_proxy', entries), ('early_only', early), ('fallback_only', final)]:
            for row in selected:
                assert dt(event['window_start_utc']) < dt(row['signal_time_utc']) < dt(event['window_end_utc'])
                ledger_file.write(json.dumps(dict(window=str(data_dir), age=age, strategy=strategy, **row)) + '\n')
            groups[strategy].extend(selected)
    summaries = {}
    for strategy, rows in groups.items():
        summaries[strategy] = {}
        for label, lo, hi in [('full', start, end), ('first_half', start, midpoint), ('second_half', midpoint, end)]:
            selected = [r for r in rows if dt(r['window_start_utc']) >= lo and dt(r['window_end_utc']) <= hi]
            summaries[strategy][label] = metrics(selected, (hi - lo).total_seconds() / 86400)
    assert abs(summaries['combined_hold_proxy']['full']['net_usd'] - summaries['early_only']['full']['net_usd'] - summaries['fallback_only']['full']['net_usd']) < 1e-8
    return dict(window=meta['window'], max_staleness_seconds=age, source_btc_events=len(source_events),
                fully_contained_events=len(events), excluded_boundary_events=len(source_events)-len(events),
                input_sha256={str(p): hashlib.sha256(p.read_bytes()).hexdigest() for p in paths},
                final_decisions=dict(statuses), paired=dict(paired), summaries=summaries,
                early_cohorts={k: metrics(v, 60) for k, v in cohorts.items()})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output-dir', type=Path, default=Path('output/crypto/15m/fallback_only_review'))
    args = parser.parse_args()
    args.output_dir.mkdir(parents=True, exist_ok=True)
    sources = [Path('output/crypto/15m/raw'), Path('output/crypto/15m/robustness/seed20260909_20251028_20251227_60d/raw')]
    results = []
    with (args.output_dir / 'ledger.jsonl').open('w', encoding='utf-8') as ledger:
        for source in sources:
            for age in (90, 60):
                results.append(analyze(source, age, ledger))
    payload = dict(model='Existing one-minute historical signal proxy; threshold fill; hold all buys to settlement; $1 BUY notional per signal; inherited fee model; no SELLs, slippage, latency, liquidity, failures or compounding.',
                   interpretation='Historical ablation only. Neither window is fresh unseen validation. Does not reproduce production ask/fill/reversal semantics.', results=results)
    (args.output_dir / 'results.json').write_text(json.dumps(payload, indent=2, ensure_ascii=False) + '\n', encoding='utf-8')
    print(json.dumps(results, indent=2, ensure_ascii=False))


if __name__ == '__main__':
    main()
