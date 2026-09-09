#!/usr/bin/env python3
"""Offline chronological replay of minute-by-minute 15m threshold policies.

This retains the existing ideal threshold fill and fee assumptions. Each minute
is a separate eligibility gate, but the market can enter only once. A skipped
minute does not permanently disqualify the market. Prices at the next minute
belong to its new gate; the final market boundary is strictly excluded.
"""
from __future__ import annotations

import argparse
import itertools
import json
from datetime import datetime
from pathlib import Path

import numpy as np

import backtest_polymarket_crypto_15m_threshold_grid as fixed


def minute_candidate(event, histories, minute, threshold, max_age=90):
    """Reuse the fixed strategy's causal selection, restricted to one minute."""
    row = fixed.process_strategy(event, histories, minute, threshold, max_age)
    if row['status'] != 'signal':
        return None
    start = datetime.fromisoformat(event['window_start_utc']).timestamp()
    timestamp = datetime.fromisoformat(row['signal_time_utc']).timestamp()
    end = min(start + (minute + 1) * 60,
              datetime.fromisoformat(event['window_end_utc']).timestamp())
    return row if timestamp < end else None


def replay_market(event, histories, policy, max_age=90):
    """No settlement outcome is used to choose the entry or policy stage."""
    for minute, threshold in zip(range(10, 15), policy):
        row = minute_candidate(event, histories, minute, threshold, max_age)
        if row is not None:
            return row
    return None


def select_entries(valid, choices):
    """Return one option index per market, or -1 for no entry."""
    selected = np.full(valid.shape[1], -1, dtype=np.int16)
    for stage, option in enumerate(choices):
        index = stage * (valid.shape[0] // 5) + option
        take = (selected < 0) & valid[index]
        selected[take] = index
    return selected


def metrics(selected, won, gross, net, mask, days):
    ids = np.flatnonzero(mask & (selected >= 0))
    options = selected[ids]
    count = len(ids)
    wins = int(won[options, ids].sum())
    gross_sum = float(gross[options, ids].sum())
    net_sum = float(net[options, ids].sum())
    return dict(markets=int(mask.sum()), signals=count, wins=wins,
                signals_per_day=count / days, hit_rate=wins / count if count else None,
                gross_cents_per_share=gross_sum / count if count else None,
                net_cents_per_share=net_sum / count if count else None,
                gross_usd_per_day=gross_sum / (100 * days),
                net_usd_per_day=net_sum / (100 * days))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--data-dir', type=Path, default=Path('output/crypto/15m/raw'))
    parser.add_argument('--output-dir', type=Path, default=Path('output/crypto/15m/production_policy'))
    parser.add_argument('--days', type=int, default=60)
    parser.add_argument('--train-days', type=int, default=30)
    parser.add_argument('--thresholds', default='60,65,70,75,80,90')
    parser.add_argument('--max-staleness-seconds', type=int, default=90)
    args = parser.parse_args()
    if not 0 < args.train_days < args.days:
        parser.error('train-days must be positive and less than days')
    if args.max_staleness_seconds < 0:
        parser.error('max-staleness-seconds cannot be negative')
    thresholds = fixed.parse_int_grid(args.thresholds, name='thresholds', lower=51, upper=99)
    ep, pp, mp = fixed.input_paths(args.data_dir, args.days)
    events = fixed.read_rows(ep)
    histories = fixed.load_histories(pp, {'BTC', 'ETH'})
    source_meta = json.loads(mp.read_text())
    start = datetime.fromisoformat(source_meta['window']['start_utc'].replace('Z', '+00:00')).timestamp()
    end = datetime.fromisoformat(source_meta['window']['end_utc'].replace('Z', '+00:00')).timestamp()
    if end - start != args.days * 86400:
        parser.error('metadata window differs from --days')
    split = start + args.train_days * 86400
    event_start = np.array([datetime.fromisoformat(e['window_start_utc']).timestamp() for e in events])
    event_end = np.array([datetime.fromisoformat(e['window_end_utc']).timestamp() for e in events])
    # Training outcomes must have completed before parameters are selected.
    masks = {'train': event_end <= split, 'test': event_start >= split,
             'full': np.ones(len(events), dtype=bool)}
    durations = {'train': args.train_days, 'test': args.days - args.train_days, 'full': args.days}
    count = len(events)
    width = len(thresholds)
    valid = np.zeros((5 * width, count), dtype=bool)
    won = np.zeros_like(valid)
    gross = np.zeros(valid.shape, dtype=float)
    net = np.zeros_like(gross)
    cache = {}
    for i, event in enumerate(events):
        for stage, minute in enumerate(range(10, 15)):
            for option, threshold in enumerate(thresholds):
                row = minute_candidate(event, histories, minute, threshold, args.max_staleness_seconds)
                if row is None:
                    continue
                j = stage * width + option
                valid[j, i] = True
                won[j, i] = row['won'] == 'true'
                gross[j, i] = row['gross_pnl_cents']
                net[j, i] = row['net_pnl_cents']
                cache[j, i] = row
        if (i + 1) % 3000 == 0:
            print(f'Prepared {i + 1}/{count} markets', flush=True)

    results = []
    selections = {}
    for choices in itertools.product(range(width), repeat=5):
        path = tuple(thresholds[j] for j in choices)
        name = '/'.join(map(str, path))
        selected = select_entries(valid, choices)
        selections[name] = choices
        row = {'policy': name, **{f'h_{minute}': h for minute, h in zip(range(10, 15), path)},
               'nondecreasing': all(a <= b for a, b in zip(path, path[1:])),
               'nonincreasing': all(a >= b for a, b in zip(path, path[1:])),
               'constant': len(set(path)) == 1}
        for period in masks:
            row.update({f'{period}_{key}': value for key, value in
                        metrics(selected, won, gross, net, masks[period], durations[period]).items()})
        results.append(row)

    # All model selection below is based ONLY on training-period metrics.
    def choose(rows, objective='net'):
        return max(rows, key=lambda r: (r[f'train_{objective}_usd_per_day'], r['train_signals'], r['policy']))

    chosen = {
        'train_selected_dynamic_net': choose(results),
        'train_selected_dynamic_gross': choose(results, 'gross'),
        'train_selected_nondecreasing': choose([r for r in results if r['nondecreasing']]),
        'train_selected_nonincreasing': choose([r for r in results if r['nonincreasing']]),
        'train_selected_constant_regate': choose([r for r in results if r['constant']]),
    }
    if 75 in thresholds:
        chosen['constant_75_regate'] = next(r for r in results if r['policy'] == '75/75/75/75/75')
    comparisons, signal_rows, daily_rows = [], [], []

    def record(name, policy, entries):
        # Reuse metrics for baselines and policies with different option sets.
        v = np.array([r is not None for r in entries])
        w = np.array([[r is not None and r['won'] == 'true' for r in entries]])
        gr = np.array([[float(r['gross_pnl_cents']) if r else 0 for r in entries]])
        ne = np.array([[float(r['net_pnl_cents']) if r else 0 for r in entries]])
        choice = np.where(v, 0, -1)
        for asset in ('ALL', 'BTC', 'ETH'):
            asset_mask = np.array([asset == 'ALL' or e['asset'] == asset for e in events])
            for period, mask in masks.items():
                comparisons.append({'name': name, 'policy': policy, 'asset': asset, 'period': period,
                                    **metrics(choice, w, gr, ne, mask & asset_mask, durations[period])})
        days = {}
        for i, row in enumerate(entries):
            if row is None:
                continue
            period = 'train' if masks['train'][i] else 'test' if masks['test'][i] else 'boundary_excluded'
            signal_rows.append({'name': name, 'policy': policy, 'evaluation_period': period, **row})
            day = row['window_start_utc'][:10]
            item = days.setdefault(day, {'name': name, 'policy': policy, 'utc_date': day, 'signals': 0,
                                         'gross_usd': 0., 'net_usd': 0.})
            item['signals'] += 1
            item['gross_usd'] += row['gross_pnl_cents'] / 100
            item['net_usd'] += row['net_pnl_cents'] / 100
        daily_rows.extend(days.values())

    for label, result in chosen.items():
        selection = select_entries(valid, selections[result['policy']])
        record(label, result['policy'], [cache.get((int(j), i)) for i, j in enumerate(selection)])
    baseline = [fixed.process_strategy(e, histories, 10, 75, args.max_staleness_seconds) for e in events]
    record('fixed_10m_75_original', '10m gate once, H75 until expiry',
           [r if r['status'] == 'signal' else None for r in baseline])
    args.output_dir.mkdir(parents=True, exist_ok=True)
    fixed.write_csv(args.output_dir / 'dynamic_policy_grid.csv', list(results[0]), results)
    fixed.write_csv(args.output_dir / 'selected_policy_comparison.csv', list(comparisons[0]), comparisons)
    fixed.write_csv(args.output_dir / 'selected_policy_signals.csv',
                    ['name', 'policy', 'evaluation_period'] + fixed.SIGNAL_FIELDS, signal_rows)
    fixed.write_csv(args.output_dir / 'selected_policy_daily.csv',
                    ['name', 'policy', 'utc_date', 'signals', 'gross_usd', 'net_usd'], daily_rows)
    meta = {
        'input_paths': {'events': str(ep), 'prices': str(pp), 'metadata': str(mp)},
        'window': source_meta['window'], 'train_days': args.train_days,
        'split_utc': datetime.fromtimestamp(split, tz=datetime.fromisoformat(events[0]['window_start_utc']).tzinfo).isoformat(),
        'split_boundary_markets_excluded_from_train_and_test': int((~masks['train'] & ~masks['test']).sum()),
        'thresholds': thresholds, 'minutes': list(range(10, 15)), 'policies_evaluated': len(results),
        'gate': 'At each exact minute use latest observations at or before it, age <= max_staleness_seconds. Both prices must be below this minute threshold.',
        'minute_skipped': 'Retry at next minute. Previous-minute eligibility and threshold are replaced.',
        'entry': 'First qualifying observation strictly after minute gate and strictly before next gate or market end; one entry per event.',
        'cost': 'Assume filled at active threshold; no slippage. Gross and original 0.07*p*(1-p) fee-adjusted metrics both reported.',
        'size': 'One share per signal; no reinvestment, capital cap, or execution model.',
        'selection': 'Maximize training daily total PNL for ALL assets, freeze entire path, replay on test without re-optimization. Fee-adjusted net is primary; gross is separately selected.',
        'validation_limit': 'Retrospective chronological holdout on already-inspected history, not fresh prospective evidence; minute-resolution feed.',
        'max_staleness_seconds': args.max_staleness_seconds,
        'chosen': {name: row['policy'] for name, row in chosen.items()},
    }
    (args.output_dir / 'metadata.json').write_text(json.dumps(meta, ensure_ascii=False, indent=2) + '\n')
    print(json.dumps({'metadata': meta, 'comparison_all': [r for r in comparisons if r['asset'] == 'ALL']}, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
