#!/usr/bin/env python3
"""Offline 19-city 80--95c full-sample replay of existing gzip archives."""
from __future__ import annotations

import argparse
from collections import Counter, defaultdict
from concurrent.futures import ProcessPoolExecutor, as_completed
import csv
from datetime import datetime, time, timezone
import gzip
import hashlib
import json
from pathlib import Path
from zoneinfo import ZoneInfo

from audit_polymarket_weather_95 import ROOT, replay, write_json, upper_wilson
from backtest_polymarket_weather_hybrid_threshold_grid import DETAIL_FIELDS, summarize

CHECKPOINTS = [time(10 + m // 60, m % 60) for m in range(0, 421, 5)]
THRESHOLDS = list(range(80, 96))
OUTPUT = ROOT / 'output/weather/high_price_80_95'


def aggregate(rows):
    statuses = Counter(r['status'] for r in rows)
    signals = [r for r in rows if r['status'] == 'signal']
    return dict(statuses=statuses, signals=len(signals), wins=sum(r['won'] == 'true' for r in signals),
                price=sum(float(r['selected_price_cents']) for r in signals),
                cents=sum(float(r['proxy_pnl_cents']) for r in signals),
                pnl=sum(float(r['stake_proxy_pnl_usd']) for r in signals),
                checkpoint_entries=sum(r['entry_kind'] == 'checkpoint' for r in signals))


def grid_point(key, a):
    n, wins = a['signals'], a['wins']
    return dict(checkpoint_local=key[0], threshold_cents=key[1],
                checkpoint_days=a['statuses']['signal'] + a['statuses']['no_signal_before_end'],
                signals=n, wins=wins, losses=n-wins, hit_rate=round(wins/n, 4) if n else None,
                failure_rate=(n-wins)/n if n else None, failure_rate_upper_95=upper_wilson(n-wins, n),
                mean_display_price_cents=round(a['price']/n, 4) if n else None,
                mean_proxy_pnl_cents=round(a['cents']/n, 4) if n else None,
                total_stake_proxy_pnl_usd=round(a['pnl'], 6) if n else None,
                mean_stake_proxy_pnl_usd=round(a['pnl']/n, 4) if n else None,
                checkpoint_entries=a['checkpoint_entries'], later_entries=n-a['checkpoint_entries'],
                excluded_days=sum(a['statuses'].values())-a['statuses']['signal']-a['statuses']['no_signal_before_end'],
                statuses=dict(a['statuses']))


def selection_key(g):
    return (g['total_stake_proxy_pnl_usd'], g['mean_stake_proxy_pnl_usd'], g['signals'],
            -g['threshold_cents'], -int(g['checkpoint_local'][:2])*60-int(g['checkpoint_local'][3:]))


def run_city(source_summary, output):
    source = json.loads(source_summary.read_text())
    city = source['city']
    directory = output / str(city['id'])
    directory.mkdir(parents=True, exist_ok=True)
    events = json.loads((source_summary.parent / 'events.json').read_text())['events']
    paths = sorted((source_summary.parent / 'days').glob('*.json.gz'))
    # Compare original discovery to archive, rather than treating absent files as no trades.
    from generate_polymarket_weather_city_starts import market_date_from_slug
    expected = {market_date_from_slug(e).isoformat() for e in events}
    assert expected == {p.name.removesuffix('.json.gz') for p in paths}, city
    totals = {}
    audit = []
    dates = []
    details_path = directory / 'candidate_daily.csv.gz'
    with gzip.open(details_path, 'wt', newline='') as detail_file:
        writer = csv.DictWriter(detail_file, fieldnames=DETAIL_FIELDS)
        writer.writeheader()
        for index, p in enumerate(paths):
            raw = p.read_bytes()
            payload = json.loads(gzip.decompress(raw))
            assert payload['fidelity_minutes'] == 1
            day = market_date_from_slug(payload['event']).isoformat()
            assert day == p.name.removesuffix('.json.gz')
            dates.append(day)
            rows = replay(payload, ZoneInfo(city['timezone']), 300,
                          checkpoint_times=CHECKPOINTS, thresholds=THRESHOLDS, cutoff_clock=time(17))
            assert len(rows) == 85 * 16
            writer.writerows(rows)
            groups = defaultdict(list)
            for r in rows:
                groups[(r['checkpoint_local'][11:16], r['threshold_cents'])].append(r)
            for key, group in groups.items():
                a = aggregate(group)
                if key not in totals:
                    totals[key] = a
                else:
                    for field in a:
                        if field == 'statuses':
                            totals[key][field].update(a[field])
                        else:
                            totals[key][field] += a[field]
            audit.append(dict(date=day, archive=str(p.relative_to(ROOT)), sha256=hashlib.sha256(raw).hexdigest(),
                              gzip_bytes=len(raw), price_points=sum(map(len, payload['histories'].values())),
                              exclusion=payload['exclusion']))
            if (index+1) % 50 == 0:
                print(f"{city['name']}: {index+1}/{len(paths)} days", flush=True)
    grid = [grid_point(k, a) for k, a in sorted(totals.items())]
    assert all(sum(g['statuses'].values()) == len(paths) for g in grid)
    selected = max((g for g in grid if g['signals']), key=selection_key, default=None)
    if selected is None:
        raise ValueError(f"No valid signals: {city['name']}")
    selected_rows = []
    with gzip.open(details_path, 'rt', newline='') as f:
        for row in csv.DictReader(f):
            if row['checkpoint_local'][11:16] == selected['checkpoint_local'] and int(row['threshold_cents']) == selected['threshold_cents']:
                selected_rows.append(row)
    assert len(selected_rows) == len(paths) == len({r['market_date'] for r in selected_rows})
    checked = aggregate(selected_rows)
    assert checked['signals'] == selected['signals']
    assert abs(checked['pnl'] - selected['total_stake_proxy_pnl_usd']) < 1e-5
    for filename, rows in [('selected_daily.csv', selected_rows), ('selected_failures.csv', [r for r in selected_rows if r['status'] == 'signal' and r['won'] == 'false'])]:
        with (directory / filename).open('w', newline='') as f:
            w = csv.DictWriter(f, fieldnames=DETAIL_FIELDS)
            w.writeheader()
            w.writerows(rows)
    result = summarize([], city['name'])
    result.update(city=city, grid=grid, selected_by_full_sample_stake_proxy_pnl=selected,
                  analysis_population=dict(method='all_settled_market_days', market_dates=len(paths)),
                  market_date_range=dict(start=min(dates), end=max(dates)), fidelity_minutes=1, max_staleness_minutes=5,
                  generated_at_utc=datetime.now(timezone.utc).isoformat(), data_source='local_full_archive',
                  requested_market_date_range=source['requested_market_date_range'],
                  grid_parameters=dict(checkpoint_start='10:00', checkpoint_end='17:00', checkpoint_step_minutes=5,
                                       thresholds_cents=THRESHOLDS, monitor_stop='min(local 17:00, actual closedTime)'),
                  archive_audit=audit, price_points=sum(a['price_points'] for a in audit),
                  missing_archive_files=[], selected_detail=selected_rows,
                  fixed_1000_by_threshold=[g for g in grid if g['checkpoint_local'] == '10:00'],
                  fixed_1400_by_threshold=[g for g in grid if g['checkpoint_local'] == '14:00'],
                  fixed_1600_by_threshold=[g for g in grid if g['checkpoint_local'] == '16:00'],
                  uncertainty_note='One-sided 95% Wilson binomial approximation; ignores day dependence and parameter selection. Descriptive only.',
                  failure_definition='Selected favourite YES is not the unique final winner; not a METAR-confirmed upward temperature reversal.',
                  comparison_note='Rules overlap: never sum across checkpoints or thresholds. Compare cities at a fixed rule; best grid is descriptive parameter search.',
                  coverage_note='Each rule explicitly excludes incomplete/stale checkpoint panels and any monitoring gap before entry or cutoff.',
                  frontend_status='Supplementary high-price study; standard 60--85c city registration retained.')
    write_json(directory / 'closed_time_full_archive.summary.json', result)
    with (directory / 'grid.csv').open('w', newline='') as f:
        w = csv.DictWriter(f, fieldnames=list(grid[0]))
        w.writeheader()
        w.writerows(grid)
    print(f"DONE {city['name']}: {selected}", flush=True)
    return result


def write_overview(reports, output):
    reports.sort(key=lambda r: r['selected_by_full_sample_stake_proxy_pnl']['total_stake_proxy_pnl_usd'], reverse=True)
    overview = [dict(city=r['city'], market_date_range=r['market_date_range'], archived_days=r['analysis_population']['market_dates'],
                     price_points=r['price_points'], selected=r['selected_by_full_sample_stake_proxy_pnl'],
                     fixed_1000_by_threshold=r['fixed_1000_by_threshold'],
                     fixed_1400_by_threshold=[g for g in r['grid'] if g['checkpoint_local'] == '14:00'],
                     fixed_1600_by_threshold=[g for g in r['grid'] if g['checkpoint_local'] == '16:00']) for r in reports]
    write_json(output / 'ALL_19_CITIES.summary.json', dict(cities=overview, archived_city_days=sum(r['archived_days'] for r in overview),
                                                         price_points=sum(r['price_points'] for r in overview)))
    lines = ['# 19城80–95¢历史显示价回测', '',
             '规范要求：各城自身IANA时区10:00–17:00，每5分钟起点；本轮用户指定80–95¢，每1¢。每条规则每天最多一次，截止取17:00与实际closedTime较早者。完整面板价格最长陈旧300秒，入场前监控有缺口即剔除。', '',
             '当前实现：全部使用已有本地归档；没有下载新数据，没有使用生产数据库。未拆分训练/样本外。每笔固定投入1 USD，代理收益为y/p−1。阈值是下限，实际显示价允许高于95¢。', '',
             '失败=所选热门档最终不是唯一赢家；没有气象归因，不能据此认定后续向上升温。历史显示价不是可成交ask、深度或VWAP，不含费用、滑点。', '',
             '## 固定10:00起点的跨城比较', '',
             '下表每个阈值都是独立规则；未将其合并为策略。括号为失败数/入场数。缺失/剔除不计作未交易。', '',
             '| 城市 | 归档日 | 80¢失败率 | 85¢失败率 | 90¢失败率 | 95¢失败率 |',
             '|---|---:|---:|---:|---:|---:|']
    for r in overview:
        by_h = {g['threshold_cents']:g for g in r['fixed_1000_by_threshold']}
        cells = [f"{by_h[h]['failure_rate']:.2%} ({by_h[h]['losses']}/{by_h[h]['signals']})" if by_h[h]['signals'] else '无有效入场' for h in (80,85,90,95)]
        lines.append('| '+ ' | '.join([r['city']['name_cn'], str(r['archived_days']), *cells])+' |')
    lines += ['', '## 固定14:00起点、90¢阈值的跨城比较', '',
              '与生产峰值条件无关，仅固定同一当地起点和阈值；按历史最终落败率从高到低排列，不是适用性判定。低覆盖和少样本需要同时查看。', '',
              '| 城市 | 入场 | 失败 | 失败率 | 失败率上界 | 累计代理美元 | 有效日/归档日 | 剔除日 |',
              '|---|---:|---:|---:|---:|---:|---:|---:|']
    fixed = [(r, next(g for g in r['fixed_1400_by_threshold'] if g['threshold_cents'] == 90)) for r in overview]
    for r, g in sorted(fixed, key=lambda pair: pair[1]['failure_rate'] if pair[1]['failure_rate'] is not None else -1, reverse=True):
        rate = f"{g['failure_rate']:.2%}" if g['signals'] else '—'
        upper = f"{g['failure_rate_upper_95']:.2%}" if g['signals'] else '—'
        lines.append(f"| {r['city']['name_cn']} | {g['signals']} | {g['losses']} | {rate} | {upper} | {g['total_stake_proxy_pnl_usd']} | {g['checkpoint_days']}/{r['archived_days']} | {g['excluded_days']} |")
    lines += ['', '## 各城全样本累计美元代理收益最大配置', '',
              '此表按累计收益排序，不是城市未来适用性或风险排名。选择偏差、日间相关性未校正；Wilson单侧95%上界仅为二项近似。不能把最优失败率作为未经选择的风险估计。', '',
              '| 城市 | 当地起点 | 阈值 | 入场 | 失败 | 失败率 | 失败率上界 | 累计代理美元 | 每笔代理美元 | 剔除日 |',
              '|---|---|---:|---:|---:|---:|---:|---:|---:|---:|']
    for r in overview:
        g = r['selected']
        lines.append(f"| {r['city']['name_cn']} | {g['checkpoint_local']} | {g['threshold_cents']}¢ | {g['signals']} | {g['losses']} | {g['failure_rate']:.2%} | {g['failure_rate_upper_95']:.2%} | {g['total_stake_proxy_pnl_usd']:.4f} | {g['mean_stake_proxy_pnl_usd']:.4f} | {g['excluded_days']} |")
    lines += ['', '## 数据覆盖', '', '| 城市 | 最早市场日 | 最晚市场日 | IANA时区 | 归档日 |', '|---|---|---|---|---:|']
    for r in overview:
        lines.append(f"| {r['city']['name_cn']} | {r['market_date_range']['start']} | {r['market_date_range']['end']} | {r['city']['timezone']} | {r['archived_days']} |")
    lines += ['', '## 验证与剩余缺口', '',
              f"覆盖{sum(r['archived_days'] for r in overview):,}个城市市场日、{sum(r['price_points'] for r in overview):,}个价格点。原发现事件与归档文件逐日集合一致；每城1360条规则；每规则状态计数等于归档日数；单一最优配置每天至多一笔，重新核算信号与收益一致。", '',
              '各城JSON含逐日源文件SHA256、元数据剔除原因、每条规则各状态计数、失败率与上界、固定10:00各阈值、单一最优配置逐日记录。candidate_daily.csv.gz保留所有候选规则回放，不能相加作为策略。', '',
              '尚未完成：2026-10-20之后的增量数据、气象归因、真实可成交收益验证。前端与离线测试验证结果见VALIDATION.md；未通过前不得称端到端交付。', '']
    (output / 'REPORT.md').write_text('\n'.join(lines))


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--source', type=Path, default=ROOT/'output/weather/consensus_95_10_19')
    ap.add_argument('--output', type=Path, default=OUTPUT)
    ap.add_argument('--workers', type=int, default=3)
    ap.add_argument('--resume', action='store_true', help='Reuse completed cities only if every source archive SHA256 still matches')
    args = ap.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    (args.output / '.gitignore').write_text('*/candidate_daily.csv.gz\n*.log\n')
    paths = sorted(p for p in args.source.rglob('summary.json') if (p.parent/'days').is_dir())
    assert len(paths) == 19, len(paths)
    if args.workers < 1:
        ap.error('--workers must be positive')
    reports, pending = [], []
    for path in paths:
        city = json.loads(path.read_text())['city']
        saved_path = args.output / str(city['id']) / 'closed_time_full_archive.summary.json'
        if args.resume and saved_path.exists():
            saved = json.loads(saved_path.read_text())
            audit = saved['archive_audit']
            expected = {str(p.relative_to(ROOT)) for p in (path.parent/'days').glob('*.json.gz')}
            if (expected == {a['archive'] for a in audit}
                and all(hashlib.sha256((ROOT/a['archive']).read_bytes()).hexdigest() == a['sha256'] for a in audit)
                and saved['grid_parameters'] == dict(checkpoint_start='10:00', checkpoint_end='17:00', checkpoint_step_minutes=5,
                    thresholds_cents=THRESHOLDS, monitor_stop='min(local 17:00, actual closedTime)')
                and saved['max_staleness_minutes'] == 5 and saved['fidelity_minutes'] == 1):
                reports.append(saved)
                print(f"REUSED {city['name']}", flush=True)
                continue
        pending.append(path)
    with ProcessPoolExecutor(max_workers=args.workers) as pool:
        jobs = [pool.submit(run_city, path, args.output) for path in pending]
        for job in as_completed(jobs):
            reports.append(job.result())
            write_overview(reports, args.output)
    assert sum(r['analysis_population']['market_dates'] for r in reports) == 4342
    write_overview(reports, args.output)


if __name__ == '__main__':
    main()
