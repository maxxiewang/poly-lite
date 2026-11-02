#!/usr/bin/env python3
"""Compare two requested filters on the already audited, fixed 142-day cohort."""
import csv
import hashlib
import json
import math

from audit_weather_price_tail_exit import ROOT, write_csv

OUT = ROOT / 'output/weather/qingdao_entry_stability_90_98'
CONFIGS = ('top3_floor45_120m', 'strict_floor55_60m', 'floor55_60m')
NAMES = dict(top3_floor45_120m='A：前2小时一直前三且≥45¢',
             strict_floor55_60m='B：前1小时一直>55¢',
             floor55_60m='边界对照：前1小时一直≥55¢')


def accepts(row, config):
    w = 120 if config == 'top3_floor45_120m' else 60
    if row['status'] != 'trade' or row[f'w{w}_complete'] != 'True':
        return None
    minimum = float(row[f'w{w}_min_price_cents'])
    if config == 'top3_floor45_120m':
        return float(row['w120_worst_rank']) <= 3 and minimum+1e-9 >= 45
    if config == 'strict_floor55_60m':
        return minimum > 55+1e-9
    if config == 'floor45_60m':
        return minimum+1e-9 >= 45
    assert config == 'floor55_60m'
    return minimum+1e-9 >= 55


def compare_one_hour_floors(s, rows):
    """Keep the fixed cohort and first signal unchanged; compare only the floor."""
    common = set(s['common_dates'])
    configs = ('floor45_60m', 'floor55_60m', 'strict_floor55_60m')
    original = {(r['threshold_cents'],r['id']):r for r in s['grid']}
    grid, paired, losses = [], [], []
    for q in range(90,99):
        candidates = [r for r in rows if int(r['threshold_cents']) == q and r['market_date'] in common]
        assert len(candidates) == len(common)
        chosen = {}
        for config in configs:
            assert all(accepts(r,config) is not None for r in candidates)
            accepted = [r for r in candidates if accepts(r,config)]
            chosen[config] = {r['market_date'] for r in accepted}
            pnl = math.fsum(float(r['stake_proxy_pnl_usd']) for r in accepted)
            for r in accepted:
                assert math.isclose(float(r['stake_proxy_pnl_usd']),int(r['final_winner'] == 'True')/float(r['entry_price'])-1,abs_tol=1e-12)
            item = dict(threshold_cents=q,filter_id=config,trades=len(accepted),
                        losses=sum(r['final_winner'] == 'False' for r in accepted),
                        total_stake_proxy_pnl_usd=pnl,mean_trade_proxy_usd=pnl/len(accepted) if accepted else None)
            if config in configs[:2]:
                ref = original[q,config]
                assert item['trades'] == ref['trades'] and item['losses'] == ref['retained_losers']
                assert math.isclose(pnl,ref['total_stake_proxy_pnl_usd'],abs_tol=1e-12)
            grid.append(item)
            losses.extend(dict(threshold_cents=q,filter_id=config,market_date=r['market_date'],bucket=r['bucket'],
                               entry_local=r['entry_local'],entry_price=r['entry_price'],
                               min_price_cents=r['w60_min_price_cents']) for r in accepted if r['final_winner'] == 'False')
        a,b,c = (chosen[k] for k in configs)
        assert c <= b <= a
        removed = [r for r in candidates if r['market_date'] in a-b]
        assert all(r['final_winner'] == 'True' for r in removed)
        paired.append(dict(threshold_cents=q,removed_winner_dates=sorted(a-b),
                           forgone_winning_proxy_usd=math.fsum(float(r['stake_proxy_pnl_usd']) for r in removed)))
    primary = sorted([r for r in grid if r['filter_id'] != configs[2]],
                     key=lambda r:(-r['total_stake_proxy_pnl_usd'],-r['trades'],r['threshold_cents'],r['filter_id']))
    best = primary[0]
    selected = []
    for row in rows:
        if int(row['threshold_cents']) != best['threshold_cents']:
            continue
        passed = accepts(row,best['filter_id'])
        selected.append(dict(market_date=row['market_date'],threshold_cents=best['threshold_cents'],filter_id=best['filter_id'],
            in_common_cohort=row['market_date'] in common,
            status='excluded' if passed is None else 'buy_hold' if passed else 'skip_filter',
            reason=(row['reason'] or 'unknown_history') if passed is None else '' if passed else 'price_below_floor',
            entry_local=row.get('entry_local'),entry_price=row.get('entry_price'),token=row.get('token'),bucket=row.get('bucket'),
            final_winner=row.get('final_winner'),exit_local=row.get('exit_local') if passed else None,
            exit_price=row.get('exit_price') if passed else None,
            stake_proxy_pnl_usd=None if passed is None else float(row['stake_proxy_pnl_usd']) if passed else 0.0))
    assert len(selected) == s['archived_days']
    assert math.isclose(math.fsum(r['stake_proxy_pnl_usd'] for r in selected if r['in_common_cohort']),best['total_stake_proxy_pnl_usd'],abs_tol=1e-12)
    result = dict(city=s['city'],market_date_range=s['market_date_range'],archived_days=s['archived_days'],
        common_days=len(common),common_dates=sorted(common),grid=grid,paired_dates=paired,selected_rule=best,
        parameters=dict(lookback_minutes=60,sample_seconds=60,max_staleness_seconds=300,stake_usd=1,
                        exit='hold_to_settlement',rank_filter=None),
        source_sha256={name:hashlib.sha256((OUT/name).read_bytes()).hexdigest() for name in ('summary.json','entry_features.csv','validation.json')},
        verification=dict(passed=True,existing_rule_aggregates_reconciled=18,higher_floor_is_subset=True,
                          removed_trades_all_winners=True,selected_daily_rows=len(selected)))
    prefix = 'comparison_1h45_vs_1h55'
    (OUT / f'{prefix}.json').write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n')
    write_csv(OUT / f'{prefix}.grid.csv',grid)
    write_csv(OUT / f'{prefix}.loss_cases.csv',losses)
    write_csv(OUT / f'{prefix}.selected_daily.csv',selected)
    lookup = {(r['threshold_cents'],r['filter_id']):r for r in grid}
    lines = ['# 青岛：前1小时一直≥45¢ vs 前1小时一直≥55¢', '',
        '两组均只要求入场前60分钟的全部采样点达到价格底线，不另加前二/前三排名。主比较为≥45¢与≥55¢，最后另列上轮严格>55¢的边界对照。', '',
        '## 固定142日的主要比较', '',
        '每笔固定1 USD名义投入，首次触发后条件不符就跳过整日，接受后持有到结算，无止损。', '',
        '| 入场门槛¢ | ≥45笔数 | ≥45输单 | ≥45累计USD | ≥45每笔USD | ≥55笔数 | ≥55输单 | ≥55累计USD | ≥55每笔USD | ≥55比≥45少USD |',
        '|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|']
    for q in range(90,99):
        a,b = (lookup[q,k] for k in configs[:2])
        lines.append(f"| {q} | {a['trades']} | {a['losses']} | {a['total_stake_proxy_pnl_usd']:+.4f} | {a['mean_trade_proxy_usd']:+.4f} | {b['trades']} | {b['losses']} | {b['total_stake_proxy_pnl_usd']:+.4f} | {b['mean_trade_proxy_usd']:+.4f} | {a['total_stake_proxy_pnl_usd']-b['total_stake_proxy_pnl_usd']:.4f} |")
    lines += ['', '## 比较结论', '',
        '在同一个回看窗口中，≥55¢选中的日期严格包含在≥45¢日期内。本样本90–98¢各门槛下，提高底线都没有再拦截输单，被额外排除的全部是最终赢家，因此交易次数和累计代理美元均下降。日期差集及放弃的赢家收益写入比较JSON。', '',
        '90¢时：≥45为74笔、0输单，累计+6.9299 USD、每笔+0.0936；≥55为53笔、0输单，累计+5.0052 USD、每笔+0.0944。提高底线少做21笔，累计少1.9247 USD，每笔平均仅略高。两种底线自身的累计最高入场门槛均为90¢。', '',
        '93–96¢时，两种包含边界的条件均留下2026-09-20这笔30°C输单。仅靠把1小时底线从45提高到55，没有让这几个门槛的输单进一步减少。该描述只适用于固定共同样本，不能外推为以后提高底线一定无用。', '',
        '## 如果55沿用上轮的严格>55¢', '',
        '| 入场门槛¢ | >55笔数 | >55输单 | >55累计USD | >55每笔USD |',
        '|---:|---:|---:|---:|---:|']
    for q in range(90,99):
        r = lookup[q,configs[2]]
        lines.append(f"| {q} | {r['trades']} | {r['losses']} | {r['total_stake_proxy_pnl_usd']:+.4f} | {r['mean_trade_proxy_usd']:+.4f} |")
    lines += ['', '93¢时的09-20输单回看最低价恰好55¢，严格>55会排除它，≥55则会放行；即便按严格>55，本样本各门槛累计代理收益仍低于≥45。严格与包含边界不可混用。', '',
        '## 规范要求、当前实现与尚未完成', '',
        f"沿用{s['archived_days']}个青岛市场日，{s['market_date_range']['start']}至{s['market_date_range']['end']}，Asia/Shanghai，{s['price_points']:,}个原始返回点，请求粒度1分钟。固定原324组共同的142日，另外34日继续显式剔除，原因见[原排除清单](excluded_dates.csv)。不将缺口当作未交易或零收益。", '',
        '用户指定从市场开盘包含目标日前价格开始，到实际closedTime之前；各门槛独立选择归档首次触发档位，首次即100¢或首次面板不新鲜则不向后重挑。回看[入场−60分钟, 入场)，每60秒采样，完整面板最长陈旧300秒。没有天气输入，不用未来补值，不重入、不换档。', '',
        '规范要求全样本描述性比较，按固定1 USD累计美元代理收益排序并报告每笔平均，不拆训练/样本外。本次重算18组≥45/≥55结果与原验证摘要逐项核对，逐笔核对y/p−1，并核对≥55日期为≥45子集、额外排除者均为赢家。原始特征已通过独立原始更新流验证。', '',
        f"18组主要比较中选定单一配置为{best['threshold_cents']}¢入场、前1小时一直≥45¢，仅该配置176日逐日回放见selected_daily文件，含共同样本标记。严格>55仅作边界对照，各组收益不叠加。", '',
        '历史显示价不是best ask、深度或VWAP，触发不证明按门槛可成交，未计费用/滑点；主表零输单不证明未来100%胜率。开盘左截断和原有缺口尚未修复，共同样本外的输单不能算作过滤成功。', '',
        '本次离线比较完成；未修改应用代码，未运行前端构建或全仓测试。前端注册未完成：本实验不是标准closed_time_full_archive.summary.json，不作为新增城市端到端交付。', '',
        '## 复现', '',
        '`python3 scripts/compare_qingdao_entry_history_windows.py`；相关离线行为测试：`python3 -m unittest discover -s scripts -p "test_weather_entry_stability*.py"`；格式检查：`git diff --check`。', '',
        '[27组数值与每笔平均](comparison_1h45_vs_1h55.grid.csv) · [比较摘要与被排除赢家日期](comparison_1h45_vs_1h55.json) · [保留输单日期](comparison_1h45_vs_1h55.loss_cases.csv) · [选定单一配置逐日回放](comparison_1h45_vs_1h55.selected_daily.csv) · [原324组报告](REPORT.md)', '']
    (OUT / 'COMPARE_1H45_VS_1H55.md').write_text('\n'.join(lines))
    print(json.dumps(dict(one_hour_comparison=result['verification'],selected_rule=best),ensure_ascii=False))


def main():
    s = json.loads((OUT / 'summary.json').read_text())
    validation = json.loads((OUT / 'validation.json').read_text())
    assert validation['passed'] and validation['rules'] == len(s['grid'])
    with (OUT / 'entry_features.csv').open() as f:
        rows = list(csv.DictReader(f))
    common = set(s['common_dates'])
    assert len(common) == s['common_days'] == 142
    assert len(rows) == s['archived_days']*9
    old = {(r['threshold_cents'],r['id']): r for r in s['grid']}
    grid, accepted_dates, boundary = [], {}, []
    for q in range(90,99):
        candidates = [r for r in rows if int(r['threshold_cents']) == q and r['market_date'] in common]
        assert len(candidates) == len(common)
        for config in CONFIGS:
            outcomes = [accepts(r,config) for r in candidates]
            assert all(v is not None for v in outcomes)
            selected = [r for r,passed in zip(candidates,outcomes) if passed]
            pnls = [float(r['stake_proxy_pnl_usd']) for r in selected]
            # Independently reconcile each accepted row to the fixed-$1 settlement formula.
            for r,pnl in zip(selected,pnls):
                assert math.isclose(pnl,int(r['final_winner'] == 'True')/float(r['entry_price'])-1,abs_tol=1e-12)
            total = math.fsum(pnls)
            r = dict(threshold_cents=q,filter_id=config,common_days=len(common),trades=len(selected),
                     losses=sum(r['final_winner'] == 'False' for r in selected),
                     total_stake_proxy_pnl_usd=total,mean_trade_proxy_usd=total/len(selected) if selected else None)
            if config != 'strict_floor55_60m':
                baseline = old[q,config]
                assert r['trades'] == baseline['trades'] and r['losses'] == baseline['retained_losers']
                assert math.isclose(total,baseline['total_stake_proxy_pnl_usd'],abs_tol=1e-12)
            grid.append(r)
            accepted_dates[q,config] = {r['market_date'] for r in selected}
        for r in candidates:
            if abs(float(r['w60_min_price_cents'])-55) < 1e-9:
                boundary.append(r)
    primary = sorted([r for r in grid if r['filter_id'] != 'floor55_60m'],
                     key=lambda r:(-r['total_stake_proxy_pnl_usd'],-r['trades'],r['threshold_cents'],r['filter_id']))
    best = primary[0]
    daily = []
    for row in rows:
        if int(row['threshold_cents']) != best['threshold_cents']:
            continue
        passed = accepts(row,best['filter_id'])
        daily.append(dict(market_date=row['market_date'],threshold_cents=best['threshold_cents'],
            filter_id=best['filter_id'],in_common_cohort=row['market_date'] in common,
            status='excluded' if passed is None else 'buy_hold' if passed else 'skip_filter',
            reason=(row['reason'] or 'unknown_history') if passed is None else '' if passed else 'price_below_or_equal_floor',
            entry_local=row.get('entry_local'),entry_price=row.get('entry_price'),token=row.get('token'),
            bucket=row.get('bucket'),final_winner=row.get('final_winner'),
            exit_local=row.get('exit_local') if passed else None,exit_price=row.get('exit_price') if passed else None,
            stake_proxy_pnl_usd=None if passed is None else float(row['stake_proxy_pnl_usd']) if passed else 0.0))
    assert len(daily) == s['archived_days']
    assert math.isclose(math.fsum(r['stake_proxy_pnl_usd'] for r in daily if r['in_common_cohort']),best['total_stake_proxy_pnl_usd'],abs_tol=1e-12)
    paired = []
    for q in range(90,99):
        a,b = (accepted_dates[q,k] for k in CONFIGS[:2])
        paired.append(dict(threshold_cents=q,both=len(a&b),a_only=sorted(a-b),b_only=sorted(b-a)))
    sources = {name:hashlib.sha256((OUT/name).read_bytes()).hexdigest()
               for name in ('summary.json','entry_features.csv','validation.json')}
    result = dict(city=s['city'],market_date_range=s['market_date_range'],archived_days=s['archived_days'],
                  common_days=len(common),common_dates=sorted(common),source_sha256=sources,
                  grid=grid,paired_dates=paired,selected_rule=best,
                  verification=dict(passed=True,existing_rule_aggregates_reconciled=18,
                                    strict_rule_day_decisions=len(common)*9,boundary55_rows=len(boundary)),
                  parameters=dict(stake_usd=1,sample_seconds=60,max_staleness_seconds=300,
                                  exit='hold_to_settlement',strict_floor='min > 55c, tolerance 1e-9c'))
    write_csv(OUT / 'comparison_2h45_vs_1h55.grid.csv',grid)
    write_csv(OUT / 'comparison_2h45_vs_1h55.boundary55.csv',boundary)
    write_csv(OUT / 'comparison_2h45_vs_1h55.selected_daily.csv',daily)
    (OUT / 'comparison_2h45_vs_1h55.json').write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n')
    lookup = {(r['threshold_cents'],r['filter_id']):r for r in grid}
    lines = ['# 青岛：前2小时前三且≥45¢ vs 前1小时>55¢', '',
             '**A**：入场前120分钟，每个采样点都排名前三且价格≥45¢。', '',
             '**B**：入场前60分钟，每个采样点价格都严格>55¢；不另加排名条件。另列≥55¢作边界对照。', '',
             '## 同一组142日：全部接受后持有到结算', '',
             '固定每笔1 USD名义投入，收益均为实际显示价代理美元。', '',
             '| 门槛¢ | A笔数 | A输单 | A累计USD | A每笔USD | B笔数 | B输单 | B累计USD | B每笔USD | B比A多USD |',
             '|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|']
    for q in range(90,99):
        a,b = (lookup[q,k] for k in CONFIGS[:2])
        lines.append(f"| {q} | {a['trades']} | {a['losses']} | {a['total_stake_proxy_pnl_usd']:+.4f} | {a['mean_trade_proxy_usd']:+.4f} | {b['trades']} | {b['losses']} | {b['total_stake_proxy_pnl_usd']:+.4f} | {b['mean_trade_proxy_usd']:+.4f} | {b['total_stake_proxy_pnl_usd']-a['total_stake_proxy_pnl_usd']:+.4f} |")
    lines += ['', '## 怎么理解', '',
              'B在全部9个入场门槛下交易次数与累计代理美元均高于A；两者各自累计最高门槛均为90¢。这只是固定历史样本的累计比较，不等于B未来更安全。', '',
              '90¢：A为35笔、0输单，累计+3.2689 USD、每笔+0.0934；B为50笔、0输单，累计+4.7083 USD、每笔+0.0942，累计多+1.4394 USD。两个条件选择的日期不互相包含，不能把笔数差直接理解成全部是B额外保留的交易；日期差集记录在JSON中。', '',
              'B在94–96¢留下了2026-09-20的30°C输单，A在全部9个门槛的主表中没有输单。前1小时更高底线与前2小时较低底线，分别约束不同长度的历史；晚入场时，早先低价可以移出1小时窗口。', '',
              '## 严格>55¢与包含55¢的差异', '',
              '| 门槛¢ | >55笔数 | >55输单 | >55累计USD | ≥55笔数 | ≥55输单 | ≥55累计USD |',
              '|---:|---:|---:|---:|---:|---:|---:|']
    for q in range(90,99):
        b,c = (lookup[q,k] for k in CONFIGS[1:])
        lines.append(f"| {q} | {b['trades']} | {b['losses']} | {b['total_stake_proxy_pnl_usd']:+.4f} | {c['trades']} | {c['losses']} | {c['total_stake_proxy_pnl_usd']:+.4f} |")
    lines += ['', '93¢时，09-20这笔输单的前1小时最低价恰好55¢，所以≥55会放行、>55会拒绝。严格边界不是原324组中的≥55规则，不能直接把原规则数字标成>55。', '',
              '## 规范要求、当前实现与尚未完成', '',
              f"原归档{s['archived_days']}日，{s['market_date_range']['start']}至{s['market_date_range']['end']}，Asia/Shanghai，6,664,145个原始返回点、请求粒度1分钟。沿用原324组共同的142日，其余34日继续剔除，原因见[原排除清单](excluded_dates.csv)。不为了本次两个条件重新扩大日期集合。", '',
              '从事件开盘包含目标日前价格至实际closedTime之前，以每个90–98¢门槛归档首次触发档位为对象；首次条件失败就跳过整日，不重挑、不重入，不止损。回看[入场−W,入场)，每60秒采样，完整面板最长陈旧300秒；并列取最差排名。不使用未来价格或天气输入。', '',
              '规范要求固定全样本、唯一赢家、完整新鲜面板、缺失为未知；本次复用已独立原始更新流验证的特征，对A及≥55共18组重新聚合与原摘要逐项核对，再计算9组严格>55，全部逐笔核对y/p−1。源摘要、特征、验证记录的SHA256写入比较JSON。没有新增训练/样本外拆分。', '',
              f"两条主要条件×9门槛按累计代理美元排序，选定单一配置为{best['threshold_cents']}¢、{NAMES[best['filter_id']]}。仅该配置的176日回放见selected_daily文件，含共同样本标记；不叠加不同条件的收益。≥55仅为边界敏感性对照，不参与这18组选择。", '',
              '历史p不是best ask、深度或VWAP，门槛触发不证明能按门槛买到。未计费用/滑点，零输单不证明未来胜率；共同样本外有输单因资料缺口未参与比较，不能归功于过滤条件。原有开盘左截断及中途数据缺口尚未修复。', '',
              '本次离线比较完成；未修改应用代码，未运行前端构建/全仓测试。前端注册未完成，本实验不属于标准closed_time_full_archive.summary.json，不视为新增城市端到端交付。', '',
              '## 复现', '',
              '`python3 scripts/compare_qingdao_entry_history_windows.py`；离线特征与首次触发验证仍使用`python3 scripts/validate_weather_entry_stability_90_98.py`。', '',
              '[比较摘要与逐门槛日期差集](comparison_2h45_vs_1h55.json) · [27组数字](comparison_2h45_vs_1h55.grid.csv) · [恰好55¢的边界样本](comparison_2h45_vs_1h55.boundary55.csv) · [选定单一配置逐日回放](comparison_2h45_vs_1h55.selected_daily.csv) · [原324组报告](REPORT.md)', '']
    (OUT / 'COMPARE_2H45_VS_1H55.md').write_text('\n'.join(lines))
    print(json.dumps(dict(verification=result['verification'],selected_rule=best,paired_90=paired[0]),ensure_ascii=False))
    compare_one_hour_floors(s, rows)


if __name__ == '__main__':
    main()
