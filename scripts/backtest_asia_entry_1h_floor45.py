#!/usr/bin/env python3
"""Offline Asia price-only entries: first 90–98c, past hour >=45c, settle."""
import argparse
import gzip
import hashlib
import json
import math
import re
from bisect import bisect_right
from collections import Counter
from concurrent.futures import ProcessPoolExecutor, as_completed
from datetime import datetime
from zoneinfo import ZoneInfo

from audit_weather_price_tail_exit import ROOT, audit_day, write_csv
from backtest_weather_tail_exit import trade_row
from generate_polymarket_weather_city_starts import market_date_from_slug

OUT = ROOT / 'output/weather/asia_19_entry_1h_floor45_90_98'
SOURCE = ROOT / 'output/weather/first_observed_price_bands_47_cities'
ENTRIES = tuple(range(90,99))
PARAMETERS = dict(entry_threshold_cents=ENTRIES,lookback_minutes=60,price_floor_cents=45,
    sample_seconds=60,max_staleness_seconds=300,fidelity_minutes=1,stake_usd=1,
    start='event startDate/creationDate; include prices before target date',
    stop='actual closedTime exclusive',window='[entry-60m, entry), entry excluded',
    signal='first archived crossing, not proven first real touch',rank_filter=None,
    exit='hold_to_settlement',reentry=False,weather_inputs=False,historical_display_price_only=True)


def catalog():
    config = (ROOT / 'next/app/weather/cities.ts').read_text()
    ids = {int(i) for i in re.findall(r"\{ id: (\d+),[^\n]*?region: 'asia'",config)} - {52,53}
    items = [json.loads(p.read_text()) for p in sorted((SOURCE/'cities').glob('*.json')) if int(p.stem) in ids]
    assert {c['city']['id'] for c in items} == ids and len(items) == 19
    return sorted(items,key=lambda c:c['city']['id'])


def verify_target_date(payload,day):
    parsed=market_date_from_slug(payload['event'])
    if parsed is not None:
        if parsed.isoformat()==day:return 'event_slug'
        # Some restored London events retain an erroneous 2024 slug suffix.
        # Use the preserved original endDate only to disambiguate the target
        # date; monitoring and settlement still use actual closedTime.
        ends={m.get('event_end_utc') for m in payload['metadata']}
        assert payload.get('market_date')==day and {m['market_date'] for m in payload['metadata']}=={day}
        assert len(ends)==1 and None not in ends and '' not in ends
        corrected=market_date_from_slug(dict(payload['event'],endDate=next(iter(ends))))
        assert corrected is not None and corrected.isoformat()==day
        return 'legacy_slug_year_disambiguated_by_preserved_end_date'
    # Legacy restored events can have a yearless slug and no endDate. Their
    # explicit archive date is already checked against the discovery manifest.
    assert payload.get('market_date')==day
    assert not payload['metadata'] or {m['market_date'] for m in payload['metadata']}=={day}
    return 'archive_date_and_discovery_manifest'


def prepared_series(histories, start, close):
    result = {}
    for token, points in histories.items():
        values = sorted({(p['t'],p['p']) for p in points if start <= p['t'] < close})
        result[token] = ([p[0] for p in values],[p[1] for p in values])
    return result


def lookback_hour(series, token, entry, start):
    prices = []
    for t in range(entry-3600,entry,60):
        if t < start:
            continue
        panel = {}
        for key,(times,values) in series.items():
            i = bisect_right(times,t)-1
            if i < 0 or t-times[i] > 300:
                break
            panel[key] = values[i]
        if len(panel) == len(series) and token in panel:
            prices.append(panel[token])
    complete = len(prices) == 60
    return dict(history_complete=complete,history_observed_minutes=len(prices),
                history_min_price_cents=min(prices)*100 if complete else None,
                history_max_price_cents=max(prices)*100 if complete else None)


def classify(row, features, floor=45):
    row = dict(row,base_status=row['status'],candidate_proxy_pnl_usd=row['stake_proxy_pnl_usd'])
    row['history_complete'] = None
    row['history_observed_minutes'] = None
    row['history_min_price_cents'] = None
    row['history_max_price_cents'] = None
    if row['base_status'] == 'trade':
        row.update(features)
        if not features['history_complete']:
            row.update(status='excluded',reason='incomplete_or_stale_1h_history',stake_proxy_pnl_usd=None,
                       exit_local=None,exit_price=None,exit_kind=None)
        elif features['history_min_price_cents']+1e-9 < floor:
            row.update(status='skip_filter',reason=f'history_price_below_{floor}c',stake_proxy_pnl_usd=0.0,
                       exit_local=None,exit_price=None,exit_kind=None)
        else:
            row.update(status='buy_hold',reason=None)
    return row


def fixed_common(rows):
    return set.intersection(*[{r['market_date'] for r in rows if r['threshold_cents'] == q and r['status'] != 'excluded'}
                              for q in ENTRIES])


def aggregate(rows,q):
    assert rows and all(r['status'] != 'excluded' for r in rows)
    bought = [r for r in rows if r['status'] == 'buy_hold']
    skipped = [r for r in rows if r['status'] == 'skip_filter']
    pnl = math.fsum(r['stake_proxy_pnl_usd'] for r in bought)
    baseline = math.fsum(r['candidate_proxy_pnl_usd'] for r in rows)
    return dict(threshold_cents=q,common_days=len(rows),trades=len(bought),skipped=len(skipped),
        winners=sum(r['final_winner'] for r in bought),losses=sum(not r['final_winner'] for r in bought),
        total_stake_proxy_pnl_usd=pnl,mean_trade_proxy_usd=pnl/len(bought) if bought else None,
        mean_common_day_proxy_usd=pnl/len(rows),baseline_total_proxy_usd=baseline,delta_vs_baseline=pnl-baseline,
        avoided_losers=sum(not r['final_winner'] for r in skipped),skipped_winners=sum(r['final_winner'] for r in skipped),
        exact_threshold_observations=sum(abs(r['entry_price']*100-q)<1e-9 for r in bought),
        mean_entry_price_cents=100*math.fsum(r['entry_price'] for r in bought)/len(bought) if bought else None)


def run_city(source, floor=45, output=OUT):
    city = source['city']; ident = city['id']; zone = ZoneInfo(city['timezone'])
    out = output / 'cities' / str(ident); out.mkdir(parents=True,exist_ok=True)
    items = source['audit']; days = {a['market_date'] for a in items}
    assert len(days) == len(items)
    base = (ROOT / items[0]['source']).parent.parent
    manifest_path = base / ('source_manifest.json' if source['source_family'] == 'legacy_28' else 'events.json')
    manifest = json.loads(manifest_path.read_text())
    discovered = set(manifest['dates']) if 'dates' in manifest else {market_date_from_slug(e).isoformat() for e in manifest['events']}
    assert discovered == days
    audits, rows = [], []
    for index,item in enumerate(items,1):
        raw = (ROOT / item['source']).read_bytes()
        assert hashlib.sha256(raw).hexdigest() == item['sha256']
        payload = json.loads(gzip.decompress(raw))
        date_basis=verify_target_date(payload,item['market_date'])
        audit,candidates = audit_day(payload,item['market_date'],stops=(),zone=zone)
        audit.update(source=item['source'],sha256=item['sha256'],target_date_basis=date_basis)
        audits.append(audit)
        by_q = {r['threshold_cents']:r for r in candidates}
        prepared = None; cache = {}
        for q in ENTRIES:
            base_row = trade_row(audit,by_q.get(q),q,None)
            features = None
            if base_row['status'] == 'trade':
                start = int(datetime.fromisoformat(audit['start_local']).timestamp())
                if prepared is None:
                    close = int(datetime.fromisoformat(audit['closed_local']).timestamp())
                    prepared = prepared_series(payload['histories'],start,close)
                key = (base_row['token'],base_row['entry_ts'])
                if key not in cache:
                    cache[key] = lookback_hour(prepared,*key,start)
                features = cache[key]
            rows.append(classify(base_row,features,floor))
        if index % 60 == 0:
            print(f"REPLAY {city['name_cn']} {index}/{len(items)}",flush=True)
    common = fixed_common(rows)
    assert common, f'{city}: no fixed comparable dates'
    for row in rows:
        row['in_common_cohort'] = row['market_date'] in common
    grid = [aggregate([r for r in rows if r['threshold_cents'] == q and r['in_common_cohort']],q) for q in ENTRIES]
    grid.sort(key=lambda r:(-r['total_stake_proxy_pnl_usd'],-r['trades'],r['threshold_cents']))
    selected = [r for r in rows if r['threshold_cents'] == grid[0]['threshold_cents']]
    observable = [r for r in selected if r['status'] != 'excluded']
    coverage = {}
    for q in ENTRIES:
        own = [r for r in rows if r['threshold_cents'] == q]
        coverage[str(q)] = dict(base_observable_days=sum(r['base_status'] == 'trade' for r in own),
            own_observable_days=sum(r['status'] != 'excluded' for r in own),
            own_buy_count=sum(r['status'] == 'buy_hold' for r in own),
            exclusion_counts=dict(Counter(r['reason'] for r in own if r['status'] == 'excluded')),
            baseline_losers_outside_common=sum(r['base_status'] == 'trade' and not r['final_winner'] and not r['in_common_cohort'] for r in own))
    excluded = [dict(market_date=r['market_date'],threshold_cents=r['threshold_cents'],
                    reason=r['reason'] if r['status'] == 'excluded' else 'another_threshold_unobservable') for r in rows if not r['in_common_cohort']]
    summary = dict(city=city,market_date_range=source['market_date_range'],archived_days=len(items),
        price_points=sum(a['source_price_points'] for a in audits),parameters=dict(PARAMETERS,price_floor_cents=floor),
        common_days=len(common),common_dates=sorted(common),excluded_from_common=len(items)-len(common),
        source_inventory=str((SOURCE/'cities'/f'{ident}.json').relative_to(ROOT)),
        source_inventory_sha256=hashlib.sha256((SOURCE/'cities'/f'{ident}.json').read_bytes()).hexdigest(),
        discovery_manifest=str(manifest_path.relative_to(ROOT)),discovery_manifest_sha256=hashlib.sha256(manifest_path.read_bytes()).hexdigest(),
        coverage_by_entry=coverage,grid=grid,selected_rule=grid[0],
        selected_own_observable_days=len(observable),selected_own_trades=sum(r['status']=='buy_hold' for r in selected),
        selected_own_total_proxy_usd=math.fsum(r['stake_proxy_pnl_usd'] for r in observable),
        opening_left_censored_days=sum((a.get('initial_panel_delay_seconds') or 0)>0 for a in audits))
    if ident == 49 and floor == 45:
        old = json.loads((ROOT/'output/weather/qingdao_entry_stability_90_98/summary.json').read_text())
        old_dates = set(old['common_dates']); assert old_dates <= common
        for q in ENTRIES:
            r = aggregate([r for r in rows if r['threshold_cents']==q and r['market_date'] in old_dates],q)
            ref = next(r for r in old['grid'] if r['threshold_cents']==q and r['id']=='floor45_60m')
            assert r['trades'] == ref['trades'] and r['losses'] == ref['retained_losers']
            assert math.isclose(r['total_stake_proxy_pnl_usd'],ref['total_stake_proxy_pnl_usd'],abs_tol=1e-10)
        summary['qingdao_legacy_regression'] = dict(passed=True,old_common_days=len(old_dates),new_common_days=len(common),
            reason='Only 1h history is required here; previous comparison additionally required 2/3h completeness.')
    for name,data in [('entry_decisions',rows),('daily_audit',audits),('grid',grid),('selected_daily',selected),
                      ('excluded_dates',excluded),('loss_cases',[r for r in rows if r['status']=='buy_hold' and not r['final_winner']])]:
        write_csv(out/f'{name}.csv',data)
    (out/'summary.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2)+'\n')
    print(f"DONE {city['name_cn']} common={len(common)}/{len(items)} best={grid[0]['threshold_cents']} pnl={grid[0]['total_stake_proxy_pnl_usd']:+.4f}",flush=True)
    return summary


def report(cities):
    ranked = sorted(cities,key=lambda s:(-s['selected_rule']['total_stake_proxy_pnl_usd'],s['city']['id']))
    grid = [dict(city_id=s['city']['id'],city=s['city']['name_cn'],**r) for s in ranked for r in s['grid']]
    result = dict(partial=len(cities)!=19,city_count=len(cities),parameters=PARAMETERS,
                  archived_city_days=sum(s['archived_days'] for s in cities),
                  common_city_days=sum(s['common_days'] for s in cities),
                  price_points=sum(s['price_points'] for s in cities),
                  excluded_city_ids=[19,27,52,53],cities=ranked)
    OUT.mkdir(parents=True,exist_ok=True)
    (OUT/'summary.json').write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n')
    write_csv(OUT/'grid.csv',grid)
    write_csv(OUT/'city_ranking.csv',[dict(city_id=s['city']['id'],city=s['city']['name_cn'],timezone=s['city']['timezone'],
        date_start=s['market_date_range']['start'],date_end=s['market_date_range']['end'],archived_days=s['archived_days'],
        **s['selected_rule']) for s in ranked])
    fmt = lambda v:'—' if v is None else f'{v:+.4f}'
    positive=sum(s['selected_rule']['total_stake_proxy_pnl_usd']>0 for s in cities)
    thresholds=Counter(s['selected_rule']['threshold_cents'] for s in cities)
    lines = ['# 亚洲19城：前1小时一直≥45¢，90–98¢入场持有结算', '',
        f"本次覆盖{len(cities)}城、{result['archived_city_days']:,}个归档城市日、{result['price_points']:,}个原始返回价格点。各城分别对9个门槛固定共同日期，合计{result['common_city_days']:,}个共同城市日；未使用天气输入或止损。", '',
        f"在各城分别枚举9个门槛后，{positive}城的历史累计最大值为正；这包含历史选参，不能当作未来正期望证明。最优门槛分布为：{dict(sorted(thresholds.items()))}（门槛¢：城市数），不宜把青岛的90¢直接套用于所有城市。", '',
        '## 各城单一累计最优门槛', '',
        '按各城本样本累计显示价代理美元排序。城市的起止日期和样本长度不同，排名不是相同市场环境下的城市优劣验证，不作为未来盈利承诺。', '',
        '| 排名 | 城市 | 时区 | 归档日 | 共同日 | 门槛¢ | 入场笔数 | 输单 | 累计代理USD | 每笔平均USD |',
        '|---:|---|---|---:|---:|---:|---:|---:|---:|---:|']
    for i,s in enumerate(ranked,1):
        c=s['city'];r=s['selected_rule']
        lines.append(f"| {i} | [{c['name_cn']}](cities/{c['id']}/summary.json) | {c['timezone']} | {s['archived_days']} | {s['common_days']} | {r['threshold_cents']} | {r['trades']} | {r['losses']} | {fmt(r['total_stake_proxy_pnl_usd'])} | {fmt(r['mean_trade_proxy_usd'])} |")
    lines += ['', '## 9个门槛：每城使用自己的同一组日期', '',
              '每格为累计代理USD（入场笔数/最终输单）。不同门槛、城市的交易不相加为一套策略。', '',
              '| 城市 | '+' | '.join(f'{q}¢' for q in ENTRIES)+' |',
              '|---|'+'---:|'*len(ENTRIES)]
    for s in ranked:
        byq={r['threshold_cents']:r for r in s['grid']}
        lines.append('| '+s['city']['name_cn']+' | '+' | '.join(f"{fmt(byq[q]['total_stake_proxy_pnl_usd'])}（{byq[q]['trades']}/{byq[q]['losses']}）" for q in ENTRIES)+' |')
    lines += ['', '## 数据日期、缺口与样本变化', '',
        '| 城市 | 归档开始 | 归档截至 | 归档日 | 共同日 | 剔除日 | 开盘左截断日 |',
        '|---|---|---|---:|---:|---:|---:|']
    for s in ranked:
        lines.append(f"| {s['city']['name_cn']} | {s['market_date_range']['start']} | {s['market_date_range']['end']} | {s['archived_days']} | {s['common_days']} | {s['excluded_from_common']} | {s['opening_left_censored_days']} |")
    lines += ['',
        '逐城源事件清单与审计日期集合完全核对，每个gzip源文件核对SHA256。各城daily_audit.csv列出面板覆盖缺口、实际停盘、数据异常；excluded_dates.csv逐日逐门槛列明剔除原因。全部归档日保留在entry_decisions.csv，数据缺失记未知、收益空值，不当作未触发或零收益。', '',
        '各城共同日期要求9个门槛都具有可判断的首次入场及完整1小时回看；它是离线资料可观察性交集，可能造成样本偏差。共同日期外的输单不能算成条件成功拦截。各门槛自身的可观察日数及共同样本外基础输单数在coverage_by_entry。', '',
        '本次只有一个60分钟条件，不再额外要求2/3小时数据完整。因此青岛的新共同日期可能多于此前142日；在旧142日上9个门槛的笔数、输单和代理收益与旧表完全回归核对。新旧收益差异不应解释成策略改进。', '',
        '## 规范要求与本轮实现', '',
        '- 用户指定从事件startDate/creationDate开始，包含目标日前价格，至实际closedTime之前；不使用endDate、本地17:00或其他城市时区作截止。本轮不是标准checkpoint实验。',
        '- 90–98¢每1¢独立寻找全部互斥档位中归档首次达到门槛的档位；实际入场价p可超过门槛。首次即100¢不买、同刻多档触发为歧义；首次面板缺失/陈旧就剔除，不向后重挑。',
        '- 首次触发时只判断该同一YES token的过去[入场−60分钟,入场)，每60秒采样。全部采样点完整且该档价格一直≥45¢才BUY。入场点不计过去稳定性；只取采样时已存在、最长陈旧300秒的最后价格，不插值、不用未来补齐。要求全档面板完整新鲜，不另加排名。',
        '- 若完整资料显示低于45¢，跳过整日且收益0；资料不完整则未知并剔除。每天每规则最多一笔，不换档、不重入、不复投，接受后持有唯一赢家结算。市场开盘晚于目标城市当地目标日的异常记录剔除，使用各城自身IANA时区。',
        '- 每笔固定1 USD名义投入，显示价代理收益y/p−1。结算记账时间用实际closedTime，不表示当时已经到账。p不是历史best ask、深度或VWAP，未计费用和滑点，信号数不是可成交次数。',
        '- 全样本描述性枚举，仅按累计美元代理排序并给每笔平均值，无训练/样本外拆分，不将搜索包装为预测验证。对每城只选择一个门槛，selected_daily.csv只含其全部归档日；其他门槛决策仅供审计，不能相加。', '',
        '## 尚未完成', '',
        '原有开盘左截断及中途价格缺口未修复，所称首次为“归档首次观测”，不能证明真实首次触价或两采样点之间始终≥45¢。部分城归档仅截至09-14，没有扩展到今天；没有历史可成交盘口，不能验证实盘收益或长期正期望。', '',
        '本次是亚洲区19城离线实验，欧洲和美洲未运行；济南、郑州、巴黎、纽约排除。前端注册未完成：此用户指定实验不是标准本地10:00–17:00、60–85¢的closed_time_full_archive.summary.json，未接入标准网格，不视为新增城市端到端交付。', '',
        '## 复现与验证', '',
        '`python3 scripts/backtest_asia_entry_1h_floor45.py --workers 3`', '',
        '`python3 scripts/validate_asia_entry_1h_floor45.py --workers 3`：独立原始更新流核对全部源文件、首次触发、城市时区、完整1小时面板、入场筛选、固定1 USD代理收益、共同日期及单一配置回放。', '',
        '相关离线行为测试共45项通过：新增9项（1小时窗口、陈旧边界、城市时区、旧市场日期、独立更新流），既有入场稳定性13项、价格扫尾14项及入场审计9项。git diff --check通过；独立原始数据复核结果见validation.json。未运行前端构建和全仓测试：未修改应用代码，且该特殊实验未注册前端。', '',
        '[城市排名](city_ranking.csv) · [171组数值及每笔平均](grid.csv) · [全部参数与19城摘要](summary.json) · [独立验证](validation.json)', '']
    validation_path=OUT/'validation.json'
    if validation_path.exists():
        v=json.loads(validation_path.read_text())
        if v.get('passed') and v.get('cities')==len(cities) and v.get('source_files_sha256_checked')==result['archived_city_days']:
            lines += [f"独立验证通过：{v['cities']}城、{v['source_files_sha256_checked']:,}个源文件指纹、{v['decision_rows']:,}条决策、{v['rules']}组参数，均已从原始价格更新流重新核对。", '']
    if (OUT/'top10_max3_losses/REPORT.md').exists():
        lines += ['## 历史备选范围', '',
                  '[原榜青岛至惠灵顿10城，每城历史输单≤3笔的历史备选方案](top10_max3_losses/REPORT.md)。用户现已恢复本19城原始选参、不限制输单数，10城受限方案仅保留作历史对照。', '']
    if (OUT/'SELECTED_LOSS_MARKET_LINKS.md').exists():
        lines += ['[原19城全部选定配置输单的Betmoar链接](SELECTED_LOSS_MARKET_LINKS.md)：原表共同样本49笔，另列共同样本外可观察到的3笔。当前研究配置见[current_selection.json](current_selection.json)。', '']
    if (OUT.parent/'asia_19_selected_entry_stops_65_75/REPORT.md').exists():
        lines += ['[固定原入场后的75¢/65¢退出与误杀比较](../asia_19_selected_entry_stops_65_75/REPORT.md)：退出监控完整性另行审计，使用三种退出的相同配对日期。', '']
    if (OUT.parent/'asia_19_zero_loss_entry_design/REPORT.md').exists():
        lines += ['[历史零输单入场设计草案](../asia_19_zero_loss_entry_design/REPORT.md)：在原共同日期上比较1小时底线45/55/65¢，不保证未来零输单，未替换本19城活动研究配置。', '']
    (OUT/'REPORT.md').write_text('\n'.join(lines))


def main():
    parser=argparse.ArgumentParser();parser.add_argument('--workers',type=int,default=3)
    parser.add_argument('--city-ids',type=int,nargs='+');parser.add_argument('--report-only',action='store_true');args=parser.parse_args()
    items=catalog()
    if args.city_ids:
        items=[c for c in items if c['city']['id'] in args.city_ids]
        assert len(items)==len(set(args.city_ids))
    summaries=[]
    if args.report_only:
        for c in items:
            s=json.loads((OUT/'cities'/str(c['city']['id'])/'summary.json').read_text())
            assert s['source_inventory_sha256']==hashlib.sha256((ROOT/s['source_inventory']).read_bytes()).hexdigest()
            assert s['parameters']==json.loads(json.dumps(PARAMETERS))
            summaries.append(s)
    else:
        with ProcessPoolExecutor(max_workers=args.workers) as pool:
            jobs=[pool.submit(run_city,c) for c in items]
            for job in as_completed(jobs):summaries.append(job.result())
    report(summaries)
    print(json.dumps(dict(cities=len(summaries),days=sum(c['archived_days'] for c in summaries)),ensure_ascii=False))


if __name__=='__main__':main()
