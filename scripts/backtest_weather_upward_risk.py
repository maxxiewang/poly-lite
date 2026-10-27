#!/usr/bin/env python3
"""Replay local weather archives for a configurable price-range upward-risk study.

No network or database access. This is a separate descriptive study, not the
standard 60--85c return grid and not a reconstruction of unavailable NWP choices.
"""
from __future__ import annotations

import argparse
from collections import Counter
from concurrent.futures import ProcessPoolExecutor, as_completed
import csv
import gzip
import hashlib
import json
from pathlib import Path

from backtest_weather_price_bands import discover_sources, write_json
from weather_upward_risk_replay import replay_day, checkpoint_labels
from weather_upward_risk_summary import summarize_city, TIERS, FRESH

ROOT = Path(__file__).resolve().parents[1]
DEFAULT = ROOT / 'output/weather/upward_risk_92_47_cities'
BOOL_FIELDS = {'final_winner_is_higher', 'complete', 'observed_eligible',
               'observed_danger', 'eligible', 'dangerous'}
FLOAT_FIELDS = {'entry_price', 'oldest_price_age_seconds'}


def write_csv(path, rows):
    rows = iter(rows)
    first = next(rows, None)
    if first is None:
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_suffix(path.suffix + '.part')
    opener = gzip.open if path.suffix == '.gz' else open
    with opener(temp, 'wt', newline='', encoding='utf-8') as f:
        writer = csv.DictWriter(f, fieldnames=list(first))
        writer.writeheader()
        for row in (first,):
            writer.writerow({k: json.dumps(v, ensure_ascii=False) if isinstance(v, (dict, list)) else v
                             for k, v in row.items()})
        for row in rows:
            writer.writerow({k: json.dumps(v, ensure_ascii=False) if isinstance(v, (dict, list)) else v
                             for k, v in row.items()})
    temp.replace(path)


def read_rows(path):
    with gzip.open(path, 'rt', newline='', encoding='utf-8') as f:
        result = []
        for row in csv.DictReader(f):
            for key, value in row.items():
                if value == '':
                    row[key] = None
                elif key in BOOL_FIELDS:
                    if value not in ('True', 'False'):
                        raise ValueError('Invalid exported boolean')
                    row[key] = value == 'True'
                elif key in FLOAT_FIELDS:
                    row[key] = float(value)
                elif key == 'city_id':
                    row[key] = int(value)
            result.append(row)
    return result


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def process_city(source, output, parameters, thresholds, force=False):
    folder = output / 'cities' / str(source['city']['id'])
    folder.mkdir(parents=True, exist_ok=True)
    checkpoint_path, audit_path = folder / 'checkpoints.csv.gz', folder / 'audit.json'
    replay_key = dict(parameters=parameters, source_fingerprint=source['fingerprint'])
    audits, rows, reused = [], [], False
    if not force and checkpoint_path.exists() and audit_path.exists():
        cached = json.loads(audit_path.read_text())
        if cached.get('replay_key') == replay_key and cached.get('checkpoint_sha256') == digest(checkpoint_path):
            audits, rows, reused = cached['audits'], read_rows(checkpoint_path), True
    if not reused:
        for index, item in enumerate(source['files']):
            path = Path(item['path'])
            raw = path.read_bytes()
            if hashlib.sha256(raw).hexdigest() != item['sha256']:
                raise ValueError('Source changed after discovery: ' + str(path))
            observations, audit = replay_day(json.loads(gzip.decompress(raw)), source['city'], item['date'],
                                            price_cap=parameters['price_cap'],
                                            price_floor=parameters.get('price_floor', 0.0),
                                            max_staleness_seconds=parameters['max_staleness_seconds'])
            audit.update(source=str(path.relative_to(ROOT)), sha256=item['sha256'])
            rows.extend(observations)
            audits.append(audit)
            if (index + 1) % 100 == 0:
                print(f"PROGRESS {source['city']['name_cn']} {index + 1}/{len(source['files'])} days", flush=True)
        write_csv(checkpoint_path, rows)
        write_json(audit_path, dict(replay_key=replay_key, checkpoint_sha256=digest(checkpoint_path), audits=audits))
    result = summarize_city(source['city'], rows, audits, price_cap=parameters['price_cap'],
                            price_floor=parameters.get('price_floor', 0.0), **thresholds)
    write_csv(folder / 'window_days.csv.gz', result.pop('window_daily'))
    result.update(source_family=source['family'], source_fingerprint=source['fingerprint'],
                  checkpoint_observations=len(rows), checkpoint_status_counts=dict(Counter(r['status'] for r in rows)),
                  days_without_fresh_checkpoint=sum(not any(a['status_counts'].get(s, 0) for s in FRESH) for a in audits),
                  checkpoint_sha256=digest(checkpoint_path), window_days_sha256=digest(folder / 'window_days.csv.gz'))
    write_json(folder / 'summary.json', result)
    print(f"CITY {source['city']['id']} {source['city']['name_cn']} days={len(audits)} checkpoints={len(rows)} mode={'cache' if reused else 'replayed'}", flush=True)
    return result


def pct(value):
    return '—' if value is None else f'{value:.2%}'


def candidate_table(rows):
    lines = ['| 城市 | 当地窗口 | 层 | 危险日/完整可入场日 | 比例 | 每时点最少入场日 | 最低面板覆盖 | 分组 |',
             '|---|---|---|---:|---:|---:|---:|---|']
    for r in rows:
        lines.append(f"| {r['city']} | {r['window_start']}–{r['window_end']} | {r['layer']} | {r['dangerous_days']}/{r['eligible_days']} | {pct(r['dangerous_day_rate'])} | {r['min_checkpoint_entries']} | {pct(r['min_checkpoint_coverage'])} | {TIERS[r['tier']]} |")
    if not rows:
        lines.append('| 无满足门槛的城市窗口 | — | — | — | — | — | — | — |')
    return lines


def report(summary, output):
    windows = [w for c in summary['cities'] for w in c['windows']]
    sort_key = lambda r: (r['tier'] != 'priority', r['dangerous_day_rate'], -r['eligible_days'], r['city_id'], r['window_start'])
    main = sorted([w for w in windows if w['scope'] == 'all' and w['tier'] in ('priority', 'secondary')], key=sort_key)
    restricted = sorted([w for w in windows if w['scope'] == 'high_85_to_cap' and w['tier'] in ('priority', 'secondary')], key=sort_key)
    p, thresholds = summary['parameters'], summary['screening_thresholds']
    floor = p.get('price_floor', 0.0)
    price_label = (f"{floor * 100:g}–{p['price_cap'] * 100:g}¢（两端包含）" if floor
                   else f"不设下限、最高{p['price_cap'] * 100:g}¢（仍排除0）")
    condition = f"{floor:.2f} ≤ p ≤ {p['price_cap']:.2f}" if floor else f"0 < p ≤ {p['price_cap']:.2f}"
    lines = [f"# {summary['city_count']}城可变入场时点向上结算风险研究", '',
             f"**规范要求与本轮指定口径**：全样本描述性统计；不拆分训练/样本外。本轮只研究最终向上风险，显示价条件为{price_label}，不以收益排序。", '',
             f"**当前实现**：{'部分试运行，非47城全量' if summary['partial'] else '全部47个已有原始价格归档城市'}；{summary['archived_city_days']:,}个市场日，{summary['price_points']:,}个原始返回价格点，{summary['checkpoint_observations']:,}个独立时点观测。", '',
             f"各城IANA当地10:00–19:00每5分钟含端点；10:00–17:00为主研究，跨越17:00的窗口为晚盘扩展。2小时窗口含两端共25个时点。历史价格请求粒度1分钟，每档最长陈旧{p['max_staleness_seconds']}秒，严格只使用决策时刻及之前的点。", '',
             f"在完整新鲜面板中先选真正热门档；只接受{condition}且不是最高开放档。区间外就跳过，不等价格进入区间、不买第二热门、不用未来数据补齐。最终赢家是上尾而入场不是上尾时，仍计向上。截止用实际closedTime，不用endDate。", '',
             '每个checkpoint是独立假设，每条规则每市场日至多一笔；绝不把相邻时点当成同一策略的重复交易。窗口危险日指窗口内曾出现任一可入场且最终向上结算的时点，每市场日只计一次；它不是人工/NWP实际交易亏损率。', '',
             '**缺口政策**：窗口内任一时点missing/stale/excluded，则整日窗口不进入主危险率的分子分母；已观察到的可入场和危险另行保留。已停盘/未开盘是已知不入场。完整无入场、价格不符和缺失分开。每时点面板覆盖分母包含全部已归档市场日。', '',
             f"门槛预先固定：完整窗口可入场日≥{thresholds['min_window_days']}；窗口内每时点入场日≥{thresholds['min_checkpoint_entries']}；每时点完整新鲜面板覆盖≥{thresholds['min_coverage']:.0%}；危险日比例≤{thresholds['priority_risk']:.0%}为优先、≤{thresholds['secondary_risk']:.0%}为次级。样本或覆盖不足优先标记证据不足，不降低标准凑名单。", '',
             '历史价格仅为显示价代理，不是历史ask、深度或成交承诺；向上结算不证明入场后实际METAR升温。未向上包含同档和向下，不能称胜率。不同城市历史范围不同，月份分解是描述，不是预测验证。', '',
             '## 筛选结果概览', '']
    main_tiers = Counter(w['tier'] for w in windows if w['scope'] == 'all')
    restricted_tiers = Counter(w['tier'] for w in windows if w['scope'] == 'high_85_to_cap')
    lines += [f"主规则共{sum(main_tiers.values())}个城市窗口：" + '；'.join(f'{TIERS[t]} {main_tiers[t]}' for t in TIERS) + '。', '',
              f"增加85¢下限的附加规则：" + '；'.join(f'{TIERS[t]} {restricted_tiers[t]}' for t in TIERS) + '。', '',
              '“证据不足”不代表安全或危险：可能是完整窗口日数不足、某些时刻少有区间内的价格、或者全档面板覆盖不足；具体原因见windows.csv。空名单不以放宽门槛补齐。', '',
              f'## 主名单：{price_label}', ''] + candidate_table(main)
    lines += ['', '## 附加候选：需要增加85¢最低价格条件', '',
              '此表是主价格区间与85¢至上限的交集；不能当成主规则的结果。CSV固定价位分箱也与主区间取交集；上限为90¢时，最后90至上限分箱仅含恰好90¢。', ''] + candidate_table(restricted)
    lines += ['', '## 全部城市数据覆盖及主规则分组', '',
              '| 城市 | IANA时区 | 市场日范围 | 归档日 | 元数据/点异常排除日 | 优先窗口 | 次级窗口 | 证据不足窗口 |',
              '|---|---|---|---:|---:|---:|---:|---:|']
    for c in summary['cities']:
        tiers = Counter(w['tier'] for w in c['windows'] if w['scope'] == 'all')
        dates = c['market_date_range']
        lines.append(f"| {c['city']['name_cn']} | {c['city']['timezone']} | {dates['start']}–{dates['end']} | {c['archived_days']} | {sum(c['exclusion_counts'].values())} | {tiers['priority']} | {tiers['secondary']} | {tiers['evidence_insufficient']} |")
    lines += ['', '## 青岛与马德里独立时点对照', '',
              '下列为单时点描述，不是入选名单；85¢下限仅为附加分层。0次向上仍需看分母，不表示无风险。', '',
              '| 城市 | 当地时刻 | 主规则向上/入场 | 主规则向上率 | 面板覆盖 | 85¢至上限向上/入场 |',
              '|---|---|---:|---:|---:|---:|']
    for c in summary['cities']:
        if c['city']['id'] not in (49, 22):
            continue
        for g in c['checkpoint_grid']:
            if g['checkpoint_local'] not in ('13:00', '14:00', '15:00', '17:00', '17:30', '18:00'):
                continue
            high = next(b for b in g['price_bands'] if b['scope'] == 'high_85_to_cap')
            lines.append(f"| {c['city']['name_cn']} | {g['checkpoint_local']} | {g['upward_count']}/{g['eligible_entries']} | {pct(g['upward_rate'])} | {pct(g['coverage'])} | {high['upward_count']}/{high['eligible_entries']} |")
    lines += ['', f"全局逐日排除原因：`{json.dumps(summary['exclusion_counts'], ensure_ascii=False)}`。", '',
              '## 产物与复现', '',
              '- `windows.csv`：所有城市、窗口和价格条件，含危险率、缺口、门槛失败原因。',
              '- `checkpoint_grid.csv` / `checkpoint_price_bands.csv`：独立时点全样本及价位分层。',
              '- `monthly_windows.csv`：月份分解，不能把不同月份或重叠窗口当独立策略。',
              '- `cities/<id>/checkpoints.csv.gz`：逐日109个时点的完整状态；`window_days.csv.gz`：窗口按日去重结果。',
              '- `cities/<id>/audit.json`：原始文件SHA256、排除原因与价格点数。',
              '- `summary.json`：完整机器摘要；独立验证结果见`validation.json`。', '',
              f"复现：`python3 scripts/backtest_weather_upward_risk.py --price-floor {floor:g} --price-cap {p['price_cap']:g} --output {output}`。", '',
              f"独立验证：`python3 scripts/validate_weather_upward_risk.py --output {output}`。", '',
              '**尚未完成/范围**：不复现缺少历史版本的NWP/人工择时，不证明可成交收益；未统一补齐各城最新日期。此专项不是标准60–85¢收益网格，未注册到标准前端、未部署，不能称前端端到端城市回测交付。', '']
    (output / 'REPORT.md').write_text('\n'.join(lines))
    write_json(output / 'candidate_cities.json', dict(partial=summary['partial'], main=main, restricted_85_to_cap=restricted))


def write_outputs(results, output, parameters, thresholds, partial):
    results.sort(key=lambda c: c['city']['id'])
    exclusions = Counter()
    for c in results:
        exclusions.update(c['exclusion_counts'])
    summary = dict(schema_version=1, partial=partial, parameters=parameters,
                   implementation_sha256={name: digest(ROOT / 'scripts' / name) for name in
                                          ('backtest_weather_upward_risk.py', 'weather_upward_risk_summary.py')},
                   screening_thresholds=thresholds, city_count=len(results),
                   archived_city_days=sum(c['archived_days'] for c in results),
                   price_points=sum(c['price_points'] for c in results),
                   checkpoint_observations=sum(c['checkpoint_observations'] for c in results),
                   exclusion_counts=dict(exclusions), cities=results)
    write_json(output / 'summary.json', summary)
    write_csv(output / 'windows.csv', (r for c in results for r in c['windows']))
    write_csv(output / 'monthly_windows.csv', (r for c in results for r in c['monthly_windows']))
    write_csv(output / 'checkpoint_grid.csv', ({k: v for k, v in r.items() if k != 'price_bands'}
                                             for c in results for r in c['checkpoint_grid']))
    write_csv(output / 'checkpoint_price_bands.csv',
              (dict(city_id=c['city']['id'], city=c['city']['name_cn'], checkpoint_local=r['checkpoint_local'], **b)
               for c in results for r in c['checkpoint_grid'] for b in r['price_bands']))
    report(summary, output)
    return summary


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, default=DEFAULT)
    parser.add_argument('--city-id', action='append', type=int)
    parser.add_argument('--sample-days', type=int, help='Explicit partial pilot, last N archived days per selected city')
    parser.add_argument('--workers', type=int, default=3)
    parser.add_argument('--force', action='store_true', help='Ignore derived checkpoint caches')
    parser.add_argument('--price-cap', type=float, default=.92)
    parser.add_argument('--price-floor', type=float, default=0.0, help='Inclusive lower display-price bound; 0 means no positive minimum')
    parser.add_argument('--max-staleness-seconds', type=int, default=300)
    parser.add_argument('--min-window-days', type=int, default=60)
    parser.add_argument('--min-checkpoint-entries', type=int, default=30)
    parser.add_argument('--min-coverage', type=float, default=.8)
    parser.add_argument('--priority-risk', type=float, default=.05)
    parser.add_argument('--secondary-risk', type=float, default=.1)
    args = parser.parse_args()
    if (args.workers < 1 or args.sample_days is not None and args.sample_days < 1
            or not 0 <= args.price_floor <= args.price_cap < 1 or args.price_cap <= 0
            or args.max_staleness_seconds < 0
            or args.min_window_days < 1 or args.min_checkpoint_entries < 1
            or not 0 <= args.min_coverage <= 1
            or not 0 <= args.priority_risk <= args.secondary_risk <= 1):
        parser.error('Invalid experiment parameters')
    args.output.mkdir(parents=True, exist_ok=True)
    if (args.city_id or args.sample_days) and args.output.resolve() == DEFAULT.resolve():
        parser.error('Partial pilots require a separate --output directory')
    if (args.price_floor != 0 or args.price_cap != .92) and args.output.resolve() == DEFAULT.resolve():
        parser.error('Changed price conditions require a separate --output directory')
    (args.output / 'validation.json').unlink(missing_ok=True)
    parameters = dict(algorithm_version=2, price_cap=args.price_cap, price_floor=args.price_floor,
                      max_staleness_seconds=args.max_staleness_seconds,
                      requested_fidelity_minutes=1, checkpoint_start='10:00', checkpoint_end='19:00',
                      checkpoint_step_minutes=5, standard_end='17:00', window_minutes=120,
                      window_endpoint_inclusive=True, stop_basis='actual closedTime exclusive',
                      entry_rule='instantaneous favourite; no waiting; exclude upper-open entry',
                      replay_code_sha256=digest(ROOT / 'scripts/weather_upward_risk_replay.py'))
    thresholds = {key: getattr(args, key) for key in ('min_window_days', 'min_checkpoint_entries',
                  'min_coverage', 'priority_risk', 'secondary_risk')}
    sources = discover_sources(args.city_id, args.sample_days)
    print(f"START {len(sources)} cities, {sum(len(s['files']) for s in sources)} days; offline only", flush=True)
    results = []
    with ProcessPoolExecutor(max_workers=args.workers) as pool:
        jobs = [pool.submit(process_city, s, args.output, parameters, thresholds, args.force) for s in sources]
        for future in as_completed(jobs):
            results.append(future.result())
    summary = write_outputs(results, args.output, parameters, thresholds, bool(args.city_id or args.sample_days))
    print('DONE ' + json.dumps({k: summary[k] for k in ('city_count', 'archived_city_days', 'price_points', 'checkpoint_observations', 'partial')}, ensure_ascii=False), flush=True)


if __name__ == '__main__':
    main()
