#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Build a non-overlapping hourly view of the single local-10:00 rule.

Replay archived raw histories offline. Never sum different checkpoint rules.
Use the same data-quality exclusions as the existing 95c study.
"""
from __future__ import annotations
import argparse
from collections import Counter
from datetime import datetime, time
import gzip
import json
from pathlib import Path
from zoneinfo import ZoneInfo

from audit_polymarket_weather_95 import cities, replay, upper_wilson, write_json


def group_first_signals(rows, zone):
    dates = [r['market_date'] for r in rows]
    if len(set(dates)) != len(dates):
        raise ValueError('Duplicate city-days: overlapping rules must not be combined')
    signals = [r for r in rows if r['status'] == 'signal']
    grouped = {h: [] for h in range(10, 19)}
    for row in signals:
        entry = datetime.fromisoformat(row['entry_decision_local']).astimezone(zone)
        if entry.date().isoformat() != row['market_date'] or not 10 <= entry.hour < 19:
            raise ValueError('Entry outside local market day / 10:00–19:00 window')
        if datetime.fromisoformat(row['checkpoint_local']).astimezone(zone).time() != time(10):
            raise ValueError('Only the single 10:00-start rule can be grouped')
        grouped[entry.hour].append(row)
    groups = []
    for hour, records in grouped.items():
        n = len(records)
        losses = sum(r['won'] == 'false' for r in records)
        pnl = sum(float(r['stake_proxy_pnl_usd']) for r in records)
        groups.append(dict(hour=hour, local_interval=f'{hour:02}:00–{hour+1:02}:00', signals=n, losses=losses, failure_rate=losses/n if n else None, failure_rate_upper_95=upper_wilson(losses, n), total_stake_proxy_pnl_usd=round(pnl, 6) if n else None, mean_stake_proxy_pnl_usd=pnl/n if n else None))
    return groups


def build_city(summary_path):
    summary = json.loads(summary_path.read_text())
    if summary['partial'] or summary['download_errors']:
        raise ValueError(f'Incomplete download: {summary_path}')
    city = summary['city']
    zone = ZoneInfo(city['timezone'])
    rows = []
    # Use the run's exact archive universe, not arbitrary stale files on disk.
    for item in sorted(summary['archive_sizes'], key=lambda s: s['date']):
        path = summary_path.parent / 'days' / f"{item['date']}.json.gz"
        with gzip.open(path, 'rt') as f:
            payload = json.load(f)
        if sum(len(v) for v in payload['histories'].values()) != item['price_points']:
            raise ValueError(f'Archive point count mismatch: {path}')
        rows.extend(replay(payload, zone, 300, checkpoint_times=[time(10)]))
    groups = group_first_signals(rows, zone)
    statuses = dict(Counter(r['status'] for r in rows))
    baseline = next(g for g in summary['grid'] if g['checkpoint_local'] == '10:00')
    if statuses != baseline['statuses'] or sum(g['signals'] for g in groups) != baseline['signals'] or sum(g['losses'] for g in groups) != baseline['losses']:
        raise ValueError(f'Hourly counts disagree with the original 10:00 rule: {city}')
    if len(rows) != summary['archived_market_days']:
        raise ValueError('Archive-day denominator mismatch')
    return dict(city=city, groups=groups, statuses=statuses, daily=rows, market_date_range=summary['market_date_range'], requested_market_date_range=summary['requested_market_date_range'], discovered_market_days=summary['discovered_market_days'], archived_market_days=len(rows), archive_exclusions=summary['archive_exclusions'], price_points=sum(x['price_points'] for x in summary['archive_sizes']), gzip_bytes=summary['gzip_total_bytes'], legacy_csv_estimated_bytes=summary['legacy_csv_estimated_bytes'], source_summary=str(summary_path.resolve()))


def markdown(results, region):
    label = {'asia':'亚洲', 'europe':'欧洲', 'america':'美洲', 'all':'全部'}[region]
    names = [r['city']['name_cn'] for r in results]
    lines = [f'# {label}区 95¢ 热门档分小时翻车审计',
        '', '## 统计口径',
        '', '范围按天气面板地区分组，限定用户经验评分≥3的城市；评分只用于确定城市范围。固定采用各城市当地10:00开始监控的单一规则，每城每天最多一次信号，按实际首次有效触发时间归入10:00–11:00、…、18:00–19:00九个互不重叠区间。',
        '', '10:00当下热门档显示价≥95¢则立即记录；否则等待之后第一次符合条件的热门档。所有时间按城市自身IANA时区解释，自动处理夏令时。区间左闭右开，11:00归入11:00–12:00。后续监控严格早于当地19:00与实际closedTime中较早者，不包含另一条“19:00当下买入”规则。',
        '', '必须有唯一赢家和有效实际停盘时间；checkpoint的完整面板须新鲜（最大陈旧5分钟），到触发前的监控不能有无法观测的面板断档。被剔除的日期不当作未触发或没翻车。当前统计不是每小时独立重新入场，也不是将五分钟网格相加。',
        '', '数据为Polymarket公开API返回的1分钟请求粒度历史显示价，归档保留全部返回价格点；不是历史best ask、深度或VWAP。每笔固定1 USD显示价代理收益为y/p−1，仅作全样本描述，不表示可成交收益或未来表现。',
        '', '## 数据覆盖和磁盘占用',
        '', '| 城市 | ID / IANA时区 | 实际市场日期 | 发现/归档日 | 无效元数据日 | 价格点 | 压缩原始归档MB |', '|---|---|---|---:|---:|---:|---:|']
    for r in results:
        c=r['city'];d=r['market_date_range']
        lines.append(f"| {c['name_cn']} | {c['id']} / {c['timezone']} | {d['start']}—{d['end']} | {r['discovered_market_days']}/{r['archived_market_days']} | {len(r['archive_exclusions'])} | {r['price_points']:,} | {r['gzip_bytes']/1e6:.1f} |")
    for interval in sorted({(r['requested_market_date_range']['start'], r['requested_market_date_range']['end']) for r in results}):
        lines.extend(['',f'请求市场日期范围：{interval[0]}至{interval[1]}；实际归档范围见表。MB按十进制计算，压缩归档为实际文件大小。'])
    lines += ['', '## 按实际首次触发时间分组',
        '', '每格为 **翻车次数 / 首次触发日数（翻车率）**。无触发表示没有样本；零翻车不等于未来零风险。相同城市日只出现一次，分组合计与原单一10:00规则完全一致。',
        '', '| 首次触发当地时间 | '+' | '.join(names)+' |', '|---|'+'---:|'*len(names)]
    for i in range(9):
        cells=[]
        for r in results:
            g=r['groups'][i]
            cells.append(f"{g['losses']} / {g['signals']}（{g['failure_rate']*100:.2f}%）" if g['signals'] else '—（无触发）')
        lines.append('| '+results[0]['groups'][i]['local_interval']+' | '+' | '.join(cells)+' |')
    lines += ['', '## 每城合计及分母审计',
        '', '| 城市 | 归档日 | 触发日 | 翻车 | 翻车率 | 未触发 | 剔除 | 累计代理美元收益 | 每笔平均代理美元收益 |', '|---|---:|---:|---:|---:|---:|---:|---:|---:|']
    for r in results:
        n=sum(g['signals'] for g in r['groups']);k=sum(g['losses'] for g in r['groups']);s=r['statuses'];no=s.get('no_signal_before_end',0);excluded=sum(s.values())-n-no;pnl=sum(g['total_stake_proxy_pnl_usd'] or 0 for g in r['groups'])
        rate=f'{100*k/n:.2f}%' if n else '无触发';mean=f'{pnl/n:.6f}' if n else '—'
        lines.append(f"| {r['city']['name_cn']} | {r['archived_market_days']} | {n} | {k} | {rate} | {no} | {excluded} | {pnl:.6f} | {mean} |")
    lines += ['', '逐项剔除原因如下（各项不能计入胜率分母）：', '']
    for r in results:
        excluded={k:v for k,v in r['statuses'].items() if k not in ('signal','no_signal_before_end')}
        lines.append('- '+r['city']['name_cn']+'：'+json.dumps(excluded,ensure_ascii=False))
        if r['archive_exclusions']:
            lines.append('  元数据无效日期：'+'；'.join(x['date']+' / '+x['reason'] for x in r['archive_exclusions']))
    lines += ['', '## 本单一规则的翻车记录',
        '', '| 城市 | 市场日期 | 当地首次触发时间 | 当时热门档 | 显示价¢ | 最终赢家 |', '|---|---|---|---|---:|---|']
    for r in results:
        for row in r['daily']:
            if row['status']=='signal' and row['won']=='false':
                lines.append(f"| {r['city']['name_cn']} | {row['market_date']} | {row['entry_decision_local']} | {row['selected_bucket']} | {row['selected_price_cents']} | {row['winning_bucket']} |")
    lines += ['', '## 验证、文件和剩余缺口',
        '', '- 已从压缩原始档案离线回放；检查逐档价格点数、每城每日唯一性、九个小时组的信号/失败合计和原10:00规则一致、所有状态日数和归档日数一致。', '- hourly_first_signal.json保存逐日记录、分小时结果、剔除状态、来源摘要及覆盖范围。原始价格在各城days/*.json.gz中，没有另存大体积分钟CSV。', '- 失败率单侧95% Wilson上界保存在小时JSON中，是未考虑跨日相关性和参数选择的二项近似；小样本尤其不能据此作未来保证。', '- 原候选网格的全样本累计美元代理收益最优配置及其单一逐日回放仍保存在每城summary.json的selected_by_full_sample_stake_proxy_pnl和selected_detail。本表只展示固定10:00规则，不将其他checkpoint结果叠加。', '- 本轮95¢、10:00–19:00补充研究不替换标准60–85¢前端摘要。95¢前端入口尚未实现，未运行对应前端API和页面验证；不能视为前端端到端交付。', '- 没有使用生产数据库或执行交易；尚未做翻车气象归因和真实可成交收益验证。', '']
    return '\n'.join(lines)


def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--region', choices=['asia','europe','america','all'], required=True)
    ap.add_argument('--input-dir', type=Path, required=True)
    args=ap.parse_args()
    results=[]
    for city in sorted(cities(args.region),key=lambda c:c['id']):
        path=args.input_dir/city['name'].lower().replace(' ','_')/'summary.json'
        result=build_city(path)
        if result['city'] != city:
            raise ValueError('City catalogue changed since archive; review scope')
        results.append(result)
        print(city['name'],'hourly unique-day replay verified',flush=True)
    write_json(args.input_dir/'hourly_first_signal.json',dict(region=args.region, rule='Single local 10:00-start, 95c first signal per city-day; monitoring strictly before min(local 19:00, actual closedTime).',fidelity_minutes=1,max_staleness_minutes=5,cities=results))
    (args.input_dir/'REPORT.md').write_text(markdown(results,args.region))
    print((args.input_dir/'REPORT.md').resolve(),flush=True)

if __name__=='__main__':
    main()
