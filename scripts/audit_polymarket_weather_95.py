#!/usr/bin/env python3
"""Public-API, resumable 95c audit; local 10:00–19:00, all settled days.

Original Gamma events and complete available CLOB minute histories are stored
per day as gzip JSON. Reuses the standard archive replay, with a 19:00 cutoff.
This supplementary study is deliberately not a 60–85c frontend summary.
"""
from __future__ import annotations
import argparse
from bisect import bisect_right
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor, as_completed
import csv
from datetime import date, datetime, time, timezone
import gzip
import io
import json
import math
from pathlib import Path
import re
from zoneinfo import ZoneInfo

from export_polymarket_temperature_reversals import ApiClient, discover_city_events, fetch_price_batch, market_threshold, yes_data
from download_polymarket_temperature_city_history import final_winner, parse_time, PRICE_FIELDS
from generate_polymarket_weather_city_starts import market_date_from_slug
from backtest_polymarket_weather_hybrid_threshold_grid import process_archived_event, summarize, selected_detail_rows, DETAIL_FIELDS

ROOT = Path(__file__).resolve().parents[1]
CHECKPOINTS = [time(h, m) for h in range(10, 19) for m in range(0, 60, 5)] + [time(19)]
VERSION = 1


def cities(region="asia"):
    """Freeze the current product IDs/ratings into each run's manifest."""
    source = (ROOT / 'next/app/weather/cities.ts').read_text()
    scores = {int(i): int(s) for i, s in re.findall(r'^  (\d+): \{ score: (\d+),', source, re.M)}
    result = []
    for line in source.splitlines():
        if "{ id:" not in line or "nameCn:" not in line:
            continue
        if region != "all" and f"region: '{region}'" not in line:
            continue
        ident = re.search(r'id: (\d+)', line)
        if not ident or scores.get(int(ident[1]), -1) < 3:
            continue
        field = lambda key: re.search(key + r": '([^']+)'", line)[1]
        result.append(dict(id=int(ident[1]), name=field('nameEn'), name_cn=field('nameCn'), timezone=field('timezone'), score=scores[int(ident[1])]))
    if not result:
        raise ValueError('No score>=3 cities found; review catalogue parser')
    return result


def write_json(path, payload):
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_name(path.name + '.part')
    temp.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + '\n')
    temp.replace(path)


def prepare(event, city):
    day = market_date_from_slug(event).isoformat()
    start = parse_time(event.get('startDate') or event.get('creationDate'))
    closed = parse_time(event.get('closedTime'))
    markets = event.get('markets', [])
    winner = final_winner(markets)
    if closed is None or start is None or closed <= start:
        return [], 'invalid_actual_closed_time'
    if winner is None:
        return [], 'no_unique_final_winner'
    metadata = []
    for market in markets:
        token, final = yes_data(market)
        metadata.append(dict(city=city, market_date=day, event_slug=event['slug'], event_start_utc=datetime.fromtimestamp(start, timezone.utc).isoformat(), event_closed_utc=datetime.fromtimestamp(closed, timezone.utc).isoformat(), bucket_title=str(market.get('groupItemTitle') or market.get('question')), bucket_threshold=market_threshold(market), yes_token=str(token), final_yes_price=final, is_winner=str(str(token) == winner).lower(), bucket_start_ts=parse_time(market.get('startDate')) or start))
    return metadata, None


def collect(client, event, city, directory):
    day = market_date_from_slug(event).isoformat()
    path = directory / f'{day}.json.gz'
    if path.exists():
        try:
            with gzip.open(path, 'rt') as f:
                saved = json.load(f)
            if saved.get('version') == VERSION and saved['event'] == event:
                return path
        except (OSError, EOFError, ValueError, KeyError):
            pass  # Interrupted or corrupt cache: refetch, then atomically replace.
    metadata, exclusion = prepare(event, city)
    histories = {}
    if not exclusion:
        closed = parse_time(event['closedTime'])
        panel = [dict(_token=m['yes_token'], _start_ts=m['bucket_start_ts'], _end_ts=closed) for m in metadata]
        histories = fetch_price_batch(client, panel, 1)
    payload = dict(version=VERSION, fetched_at=datetime.now(timezone.utc).isoformat(), fidelity_minutes=1, event=event, metadata=metadata, exclusion=exclusion, histories=histories)
    directory.mkdir(parents=True, exist_ok=True)
    temp = path.with_name(path.name + '.part')
    with gzip.open(temp, 'wt', encoding='utf-8') as f:
        json.dump(payload, f, ensure_ascii=False, separators=(',', ':'))
    temp.replace(path)
    return path


def coverage_intervals(histories, tokens, max_age):
    result = {}
    for token in tokens:
        points = sorted({int(p['t']) for p in histories.get(token, []) if 0 <= float(p['p']) <= 1})
        intervals = []
        for timestamp in points:
            if intervals and timestamp <= intervals[-1][1]:
                intervals[-1][1] = timestamp + max_age
            else:
                intervals.append([timestamp, timestamp + max_age])
        result[token] = ([v[0] for v in intervals], intervals)
    return result


def fresh_through(histories, tokens, start, end, max_age, coverage=None):
    """No unobservable gap before the first signal; never backfill from future."""
    coverage = coverage if coverage is not None else coverage_intervals(histories, tokens, max_age)
    for token in tokens:
        starts, intervals = coverage[token]
        i = bisect_right(starts, start) - 1
        if i < 0 or intervals[i][1] < end:
            return False
    return True


def replay(payload, zone, max_age, *, checkpoint_times=None, thresholds=None, cutoff_clock=time(19)):
    checkpoint_times = CHECKPOINTS if checkpoint_times is None else checkpoint_times
    thresholds = [95] if thresholds is None else thresholds
    if payload['exclusion']:
        day = market_date_from_slug(payload['event'])
        return [dict(market_date=day.isoformat(), checkpoint_local=datetime.combine(day, c, zone).isoformat(), threshold_cents=h, event_slug=payload['event']['slug'], status=payload['exclusion']) for c in checkpoint_times for h in thresholds]
    meta, histories = payload['metadata'], payload['histories']
    tokens = [m['yes_token'] for m in meta]
    coverage = coverage_intervals(histories, tokens, max_age)
    rows = process_archived_event(meta, histories, checkpoint_times, thresholds, zone, max_age, cutoff_clock=cutoff_clock)
    day = date.fromisoformat(meta[0]['market_date'])
    actual_close = parse_time(meta[0]['event_closed_utc'])
    if actual_close is None:
        return rows
    cutoff = min(actual_close, int(datetime.combine(day, cutoff_clock, zone).timestamp()))
    for row in rows:
        if row['status'] not in ('signal', 'no_signal_before_end'):
            continue
        start = int(datetime.fromisoformat(row['checkpoint_local']).timestamp())
        end = int(datetime.fromisoformat(row['entry_decision_local']).timestamp()) if row['status'] == 'signal' else max(start, cutoff - 1)
        if not fresh_through(histories, tokens, start, end, max_age, coverage):
            # Do not call an unobserved potential earlier crossing a no-trade.
            row.update(status='monitoring_panel_gap', won='', stake_proxy_pnl_usd='', proxy_pnl_cents='')
    return rows


def upper_wilson(failures, n):
    if not n:
        return None
    z = 1.6448536269514722  # one-sided 95%, descriptive binomial approximation
    p = failures / n
    return (p + z*z/(2*n) + z*math.sqrt(p*(1-p)/n + z*z/(4*n*n))) / (1 + z*z/n)


def legacy_csv_bytes(payload):
    out = io.StringIO(newline='')
    writer = csv.DictWriter(out, fieldnames=PRICE_FIELDS)
    writer.writeheader()
    for m in payload['metadata']:
        for p in payload['histories'].get(m['yes_token'], []):
            writer.writerow(dict(city=m['city'], market_date=m['market_date'], event_slug=m['event_slug'], yes_token=m['yes_token'], bucket_title=m['bucket_title'], observed_utc=datetime.fromtimestamp(int(p['t']), timezone.utc).isoformat(), timestamp=p['t'], price=p['p']))
    return len(out.getvalue().encode())


def report(city, paths, directory, discovered_count, requested, partial, errors):
    rows, sizes, archive_gaps = [], [], []
    for path in sorted(paths):
        with gzip.open(path, 'rt') as f:
            payload = json.load(f)
        rows.extend(replay(payload, ZoneInfo(city['timezone']), 300))
        points = sum(len(v) for v in payload['histories'].values())
        item = dict(date=market_date_from_slug(payload['event']).isoformat(), price_points=points, gzip_bytes=path.stat().st_size)
        # Exact legacy-CSV serialization for the first 3 downloaded days only.
        if len(sizes) < 3:
            item['legacy_csv_bytes'] = legacy_csv_bytes(payload)
        sizes.append(item)
        if payload['exclusion']:
            archive_gaps.append(dict(date=item['date'], reason=payload['exclusion']))
    result = summarize(rows, city['name'])
    result.update(study=f"{city['name']} 95c reversal audit 10:00–19:00", rule=result['rule'].replace('17:00', '19:00'), city=city, fidelity_minutes=1, max_staleness_minutes=5, requested_market_date_range=requested, discovered_market_days=discovered_count, archived_market_days=len(paths), partial=partial or bool(errors), download_errors=errors, archive_exclusions=archive_gaps, archive_sizes=sizes, gzip_total_bytes=sum(x['gzip_bytes'] for x in sizes), grid_parameters=dict(checkpoint_start='10:00', checkpoint_end='19:00', checkpoint_step_minutes=5, thresholds_cents=[95], monitor_stop='min(local 19:00, actual closedTime)'), uncertainty_note='One-sided 95% Wilson binomial upper bound; dependence between days and full-sample parameter selection are not accounted for. Not a forecast guarantee.', frontend_status='Supplementary 95c study; not registered as the standard 60–85c summary.')
    by_time = defaultdict(list)
    for row in rows:
        by_time[row['checkpoint_local'][11:16]].append(row)
    for grid in result['grid']:
        group = by_time[grid['checkpoint_local']]
        losses = grid['signals'] - grid['wins']
        grid.update(losses=losses, failure_rate=losses/grid['signals'] if grid['signals'] else None, failure_rate_upper_95=upper_wilson(losses, grid['signals']), statuses=dict(Counter(r['status'] for r in group)))
    result['selected_detail'] = selected_detail_rows(rows, result['selected_by_full_sample_stake_proxy_pnl'])
    result['failure_cases_by_rule'] = [r for r in rows if r['status'] == 'signal' and r['won'] == 'false']
    result['failure_case_note'] = 'Candidate rules overlap. Rows are not additive portfolio trades; selected_detail contains only one selected rule.'
    result['market_date_range'] = dict(start=min((r['market_date'] for r in rows), default=None), end=max((r['market_date'] for r in rows), default=None))
    total_points = sum(s['price_points'] for s in sizes)
    sampled = [s for s in sizes if 'legacy_csv_bytes' in s and s['price_points']]
    result['legacy_csv_estimated_bytes'] = round(total_points * sum(s['legacy_csv_bytes'] for s in sampled)/sum(s['price_points'] for s in sampled)) if sampled else None
    write_json(directory / 'summary.json', result)
    for filename, records in [('selected_daily.csv', result['selected_detail']), ('failure_cases.csv', result['failure_cases_by_rule'])]:
        with (directory / filename).open('w', newline='') as f:
            writer = csv.DictWriter(f, fieldnames=DETAIL_FIELDS)
            writer.writeheader()
            writer.writerows(records)
    with (directory / 'grid.csv').open('w', newline='') as f:
        writer = csv.DictWriter(f, fieldnames=list(result['grid'][0]) if result['grid'] else ['checkpoint_local'])
        writer.writeheader(); writer.writerows(result['grid'])
    return result


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--region', choices=['asia', 'europe', 'america', 'all'], default='asia')
    ap.add_argument('--city', action='append', help='English city within selected region; default Asia score>=3')
    ap.add_argument('--start-date', type=date.fromisoformat, default=date(2025, 1, 1))
    ap.add_argument('--end-date', type=date.fromisoformat, required=True)
    ap.add_argument('--sample-days', type=int, help='Explicit partial pilot only; most recent N settled days')
    ap.add_argument('--workers', type=int, default=4)
    ap.add_argument('--offline', action='store_true')
    ap.add_argument('--output-dir', type=Path, default=ROOT/'output/weather/consensus_95_10_19')
    args = ap.parse_args()
    if args.end_date < args.start_date or args.workers < 1 or (args.sample_days is not None and args.sample_days < 1):
        ap.error('Invalid range/workers/sample-days')
    catalogue = cities(args.region)
    if args.city:
        unknown = set(args.city)-{c['name'] for c in catalogue}
        if unknown: ap.error(f'Unknown cities: {unknown}')
        catalogue = [c for c in catalogue if c['name'] in args.city]
    requested = dict(start=args.start_date.isoformat(), end=args.end_date.isoformat())
    overview = []
    for city in catalogue:
        directory = args.output_dir/city['name'].lower().replace(' ', '_')
        client = ApiClient(request_delay=.15, attempts=3)
        discovery = directory/'events.json'
        if args.offline:
            saved = json.loads(discovery.read_text())
            if saved['requested'] != requested: raise ValueError('Offline discovery date range mismatch')
            events = saved['events']
        else:
            events = discover_city_events(client, city['name'], args.start_date, args.end_date)
            write_json(discovery, dict(requested=requested, city=city, events=events))
        chosen = events[-args.sample_days:] if args.sample_days else events
        paths, errors = [], []
        print(f"{city['name']}: {len(events)} discovered; {len(chosen)} requested", flush=True)
        if args.offline:
            for event in chosen:
                path = directory/'days'/f'{market_date_from_slug(event).isoformat()}.json.gz'
                if path.exists(): paths.append(path)
                else: errors.append(dict(date=market_date_from_slug(event).isoformat(), error='archive_missing'))
        else:
            with ThreadPoolExecutor(max_workers=args.workers) as pool:
                jobs = {pool.submit(collect, client, e, city['name'], directory/'days'): e for e in chosen}
                for future in as_completed(jobs):
                    event = jobs[future]
                    try: paths.append(future.result())
                    except Exception as exc:
                        errors.append(dict(date=market_date_from_slug(event).isoformat(), error=str(exc)))
                    if (len(paths)+len(errors)) % 10 == 0 or len(paths)+len(errors) == len(chosen):
                        print(f"{city['name']}: {len(paths)} saved, {len(errors)} errors / {len(chosen)}", flush=True)
        summary = report(city, paths, directory, len(events), requested, bool(args.sample_days), errors)
        overview.append(dict(city=city, days=len(paths), discovered=len(events), partial=summary['partial'], gzip_bytes=summary['gzip_total_bytes'], estimated_csv_bytes=summary['legacy_csv_estimated_bytes'], summary=str(directory/'summary.json')))
        write_json(args.output_dir/'overview.json', overview)
        print(json.dumps(overview[-1], ensure_ascii=False), flush=True)
    return 1 if any(o['partial'] for o in overview) and not args.sample_days else 0

if __name__ == '__main__':
    raise SystemExit(main())
