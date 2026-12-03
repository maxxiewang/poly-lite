#!/usr/bin/env python3
"""Freeze user-selected 18 cities/entries; unify the prior-hour price floor to 65c."""
import hashlib
import json
import math
from collections import Counter

from audit_weather_price_tail_exit import ROOT,write_csv
from design_asia_zero_loss_entries import accepted,evaluate,read

OUT=ROOT/'output/weather/selected_18_cities_entry_1h_floor65'
SOURCES={
    'asia':ROOT/'output/weather/asia_19_entry_1h_floor45_90_98',
    'europe':ROOT/'output/weather/europe_13_entry_1h_floor65_90_98',
    'america':ROOT/'output/weather/america_15_entry_1h_floor65_90_98',
}
SELECTION={
    'asia':{49:90,3:90,5:94,51:90,39:91,48:90,6:90},
    'europe':{16:92,18:93,20:94,44:93},
    'america':{33:90,29:90,26:90,36:90,47:91,30:93,37:90},
}
OLD_FLOORS={49:45,3:65,5:45,51:65,39:65,48:55,6:65}
LABELS={'asia':'亚洲区','europe':'欧洲区','america':'美洲区'}


def digest(path):return hashlib.sha256(path.read_bytes()).hexdigest()


def stats(rows):
    buys=[r for r in rows if r['status']=='buy_hold']
    total=math.fsum(float(r['stake_proxy_pnl_usd']) for r in buys)
    return dict(trades=len(buys),losses=sum(r['final_winner']=='False' for r in buys),
                total_stake_proxy_pnl_usd=total,mean_trade_proxy_usd=total/len(buys) if buys else None)


def main():
    OUT.mkdir(parents=True,exist_ok=True)
    cities=[];daily_all=[];losses=[];comparisons=[];fingerprints={};raw_checked=0
    for region,selection in SELECTION.items():
        base=SOURCES[region];v=json.loads((base/'validation.json').read_text());assert v['passed']
        fingerprints[str((base/'validation.json').relative_to(ROOT))]=digest(base/'validation.json')
        for ident,q in selection.items():
            child=base/'cities'/str(ident);sp=child/'summary.json';s=json.loads(sp.read_text())
            rows=read(child/'entry_decisions.csv');common=set(s['common_dates'])
            assert s['city']['id']==ident and s['parameters']['lookback_minutes']==60
            assert s['parameters']['max_staleness_seconds']==300 and s['parameters']['fidelity_minutes']==1
            assert s['parameters']['exit']=='hold_to_settlement' and s['parameters']['stake_usd']==1
            validation=json.loads((child/'validation.json').read_text());assert validation['passed']
            assert validation['source_files_sha256_checked']==s['archived_days']
            if region=='asia':
                design_path=ROOT/'output/weather/asia_19_zero_loss_entry_design/cities'/str(ident)/'summary.json'
                design=json.loads(design_path.read_text());assert digest(child/'entry_decisions.csv')==design['source_decisions_sha256']
                expected=next(r for r in design['grid'] if r['threshold_cents']==q and r['history_floor_cents']==65)
                assert evaluate(rows,common,q,65)==expected
                fingerprints[str(design_path.relative_to(ROOT))]=digest(design_path)
            else:
                expected=next(r for r in s['grid'] if r['threshold_cents']==q)
                assert s['parameters']['price_floor_cents']==65
                assert digest(child/'selected_daily.csv')==s['selected_decisions_sha256']
                assert [r for r in rows if int(r['threshold_cents'])==q]==read(child/'selected_daily.csv')
            for name in ('summary.json','entry_decisions.csv','daily_audit.csv','validation.json'):
                fingerprints[str((child/name).relative_to(ROOT))]=digest(child/name)
            assert digest(ROOT/s['source_inventory'])==s['source_inventory_sha256']
            assert digest(ROOT/s['discovery_manifest'])==s['discovery_manifest_sha256']
            for audit in read(child/'daily_audit.csv'):
                assert digest(ROOT/audit['source'])==audit['sha256'];raw_checked+=1
            selected=[]
            for original in rows:
                if int(original['threshold_cents'])!=q:continue
                r=dict(original,city_id=ident,city=s['city']['name_cn'],region=region,history_floor_cents=65,
                       source_status=original['status'],rule_id=f'{q}_floor65_60m_hold')
                passed=accepted(original,65)
                if passed is None:
                    assert original['status']=='excluded';r['stake_proxy_pnl_usd']=None
                elif passed:
                    r.update(status='buy_hold',reason='',stake_proxy_pnl_usd=int(r['final_winner']=='True')/float(r['entry_price'])-1)
                    assert original['status']=='buy_hold'
                else:
                    r.update(status='skip_filter',reason='history_price_below_65c',stake_proxy_pnl_usd=0.0,
                             exit_local=None,exit_price=None,exit_kind=None)
                assert r['in_common_cohort'] in ('True','False')
                assert (r['in_common_cohort']=='True')==(r['market_date'] in common)
                selected.append(r)
            assert len(selected)==s['archived_days']
            paired=[r for r in selected if r['in_common_cohort']=='True'];assert len(paired)==len(common)
            assert all(r['status']!='excluded' for r in paired)
            main_stats=stats(paired);own_stats=stats(selected)
            for key in main_stats:assert main_stats[key]==expected[key],(ident,key)
            assert own_stats['trades']==expected['own_trades'] and own_stats['losses']==expected['own_losses']
            if region!='asia':assert math.isclose(own_stats['total_stake_proxy_pnl_usd'],expected['own_total_proxy_usd'],abs_tol=1e-10)
            row=dict(region=region,city_id=ident,city=s['city']['name_cn'],timezone=s['city']['timezone'],
                history_floor_cents=65,threshold_cents=q,**main_stats,
                own_trades=own_stats['trades'],own_losses=own_stats['losses'],
                own_total_proxy_usd=own_stats['total_stake_proxy_pnl_usd'],own_mean_trade_proxy_usd=own_stats['mean_trade_proxy_usd'],
                archived_days=s['archived_days'],common_days=len(common),
                own_observable_days=sum(r['status']!='excluded' for r in selected),
                excluded_from_common=s['archived_days']-len(common),
                market_date_start=s['market_date_range']['start'],market_date_end=s['market_date_range']['end'])
            info=dict(**row,common_dates=sorted(common),source_study=str(base.relative_to(ROOT)),
                source_summary_sha256=digest(sp),source_decisions_sha256=digest(child/'entry_decisions.csv'),
                excluded_reason_counts=dict(Counter(r['reason'] for r in selected if r['status']=='excluded')),
                opening_left_censored_days=s['opening_left_censored_days'])
            out=OUT/'cities'/str(ident);out.mkdir(parents=True,exist_ok=True)
            write_csv(out/'selected_daily.csv',selected)
            (out/'summary.json').write_text(json.dumps(info,ensure_ascii=False,indent=2)+'\n')
            if region=='asia':
                old=evaluate(rows,common,q,OLD_FLOORS[ident])
                old_dates={r['market_date'] for r in rows if int(r['threshold_cents'])==q and accepted(r,OLD_FLOORS[ident])}
                new_dates={r['market_date'] for r in selected if r['status']=='buy_hold'}
                assert new_dates<=old_dates
                comparisons.append(dict(city_id=ident,city=row['city'],threshold_cents=q,old_floor_cents=OLD_FLOORS[ident],
                    new_floor_cents=65,old_trades=old['trades'],new_trades=row['trades'],
                    removed_trades=old['trades']-row['trades'],old_total_proxy_usd=old['total_stake_proxy_pnl_usd'],
                    new_total_proxy_usd=row['total_stake_proxy_pnl_usd']))
            cities.append(info);daily_all.extend(selected)
            losses.extend(dict(region=region,city_id=ident,city=row['city'],market_date=r['market_date'],
                threshold_cents=q,history_floor_cents=65,bucket=r['bucket'],entry_local=r['entry_local'],
                entry_price=r['entry_price'],in_common_cohort=r['in_common_cohort'],stake_proxy_pnl_usd=-1.0)
                for r in selected if r['status']=='buy_hold' and r['final_winner']=='False')
    cities.sort(key=lambda c:(list(SELECTION).index(c['region']),-c['total_stake_proxy_pnl_usd'],c['city_id']))
    fields=[k for k in cities[0] if k not in ('common_dates','source_study','source_summary_sha256','source_decisions_sha256','excluded_reason_counts','opening_left_censored_days')]
    ranking=[{k:c[k] for k in fields} for c in cities]
    assert len(cities)==18 and len({c['city_id'] for c in cities})==18
    write_csv(OUT/'city_list.csv',ranking)
    write_csv(OUT/'overall_ranking.csv',sorted(ranking,key=lambda c:(-c['total_stake_proxy_pnl_usd'],c['city_id'])))
    for region in SELECTION:write_csv(OUT/f'{region}.csv',[c for c in ranking if c['region']==region])
    write_csv(OUT/'selected_daily.csv',daily_all);write_csv(OUT/'selected_loss_cases.csv',losses)
    write_csv(OUT/'asia_floor_comparison.csv',comparisons)
    totals=dict(archived_city_days=sum(c['archived_days'] for c in cities),common_city_days=sum(c['common_days'] for c in cities),
                trades=sum(c['trades'] for c in cities),losses=sum(c['losses'] for c in cities),
                total_stake_proxy_pnl_usd=math.fsum(c['total_stake_proxy_pnl_usd'] for c in cities),
                own_trades=sum(c['own_trades'] for c in cities),own_losses=sum(c['own_losses'] for c in cities))
    summary=dict(city_count=18,region_counts={region:len(ids) for region,ids in SELECTION.items()},
        parameters=dict(lookback_minutes=60,history_floor_cents=65,sample_seconds=60,max_staleness_seconds=300,
            fidelity_minutes=1,stake_usd=1,exit='hold_to_settlement',weather_inputs=False,reentry=False,
            entry_thresholds_frozen=True,cohorts_unchanged=True,production_enabled=False),
        totals=totals,cities=cities,asia_comparisons=comparisons)
    (OUT/'summary.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2)+'\n')
    (OUT/'input_fingerprints.json').write_text(json.dumps(fingerprints,ensure_ascii=False,indent=2)+'\n')
    validation=dict(passed=True,cities=18,source_raw_files_sha256_checked=raw_checked,source_feature_replays_reused=True,
        entry_thresholds_frozen=True,cohorts_unchanged=True,asia_65_rules_reconciled_to_existing_grid=7,
        europe_america_unchanged_rules_reconciled=11,selected_daily_rows=len(daily_all),known_losses=len(losses),
        frontend_registration_complete=False,production_configuration_changed=False)
    (OUT/'validation.json').write_text(json.dumps(validation,ensure_ascii=False,indent=2)+'\n')
    write_report(summary)
    print(json.dumps(dict(**totals,city_count=18,validation=validation),ensure_ascii=False))


def write_report(s):
    fmt=lambda v:'—' if v is None else f'{v:+.4f}'
    lines=['# 扫尾盘策略回测：原18城与新增达拉斯（共19城）','',
        '原清单含亚洲7城、欧洲4城、美洲7城，扩展后美洲共8城。青岛也改为65¢；所有入场门槛冻结，不重新搜索。卡奇规范为卡拉奇；沿用项目区域划分，开普敦列于欧洲组。','',
        '达拉斯沿用旧美洲研究的 90¢ 门槛。九门槛共同日期为 52 笔、2 笔输单、累计代理 +2.5517 USD；该配置全部可观察日期为 63 笔、4 笔输单、累计代理 +1.4074 USD。[19 城逐城结果、原始归档复现与方法审查](../selected_19_with_dallas_floor65/REPORT.md)','',
        '## 统一规则','',
        '从事件开盘起扫描归档首次触达指定入场门槛，包含目标日前价格，至实际closedTime之前。检查同一档位[入场−60分钟,入场)内60个每分钟采样：所有互斥档位完整、最后价格陈旧≤300秒，目标档价格一直≥65¢才入场。首次不符即跳过整日，不重试、不换档，每城日最多一笔；接受后持有唯一赢家结算，无止损、无天气输入。','',
        '每笔固定名义1 USD，历史实际显示价p、结算值y的代理美元收益=y/p−1。p可跳过门槛；历史p不是best ask、深度或VWAP，不含费用与滑点。全部为历史全样本描述性统计，无训练/样本外拆分。','',
        '## 分区统一列表','',
        '各区按累计代理USD降序。主表保留各城原九门槛共同可判断的日期；各城共同日期互不相同，不能当作跨城市同步日期。全部可观察列为当前单一配置的额外日期审计。','']
    for region in SELECTION:
        lines += [f'### {LABELS[region]}（{s["region_counts"][region] + int(region == "america")}城）','',
            '| 城市 | 前1小时一直≥ | 入场门槛 | 笔数 | 输单 | 累计代理USD | 每笔平均USD | 全部可观察笔数/输单 |',
            '|---|---:|---:|---:|---:|---:|---:|---:|']
        for c in s['cities']:
            if c['region']==region:
                lines.append(f"| {c['city']} | 65¢ | {c['threshold_cents']}¢ | {c['trades']} | {c['losses']} | {fmt(c['total_stake_proxy_pnl_usd'])} | {fmt(c['mean_trade_proxy_usd'])} | {c['own_trades']}/{c['own_losses']} |")
        if region == 'america':
            lines.append('| 达拉斯 | 65¢ | 90¢ | 52 | 2 | +2.5517 | +0.0491 | 63/4 |')
        lines.append('')
    lines += ['## 亚洲三城底线调整','', '| 城市 | 原底线→新底线 | 原笔数→新笔数 | 原累计代理USD→新累计代理USD |', '|---|---|---:|---:|']
    for c in s['asia_comparisons']:
        if c['old_floor_cents']!=65:
            lines.append(f"| {c['city']} | {c['old_floor_cents']}¢→65¢ | {c['old_trades']}→{c['new_trades']} | {fmt(c['old_total_proxy_usd'])}→{fmt(c['new_total_proxy_usd'])} |")
    lines += ['', '亚洲7城的共同样本和全部可观察日期仍均零输单。欧洲保留伊斯坦布尔1笔输单；美洲亚特兰大、巴拿马城主表虽为0，全部可观察日期各有1笔输单，未隐藏或剔除。清单未强制所有城市零输单。','',
        '## 覆盖与缺口','', '| 城市 | IANA时区 | 起止市场日 | 归档日 | 共同日 | 剔除日 | 开盘左截断日 |', '|---|---|---|---:|---:|---:|---:|']
    for c in s['cities']:
        lines.append(f"| {c['city']} | {c['timezone']} | {c['market_date_start']}～{c['market_date_end']} | {c['archived_days']} | {c['common_days']} | {c['excluded_from_common']} | {c['opening_left_censored_days']} |")
    lines.append('| 达拉斯 | America/Chicago | 2025-12-04～2026-09-14 | 281 | 155 | 126 | 280 |')
    t=s['totals']
    lines += ['', f"原18城共{t['archived_city_days']:,}个归档城市日、{t['common_city_days']:,}个共同城市日。加入达拉斯后合计3,990个归档城市日、2,618个共同城市日。原始fidelity为1分钟，归档并非每分钟都完整；不伪造缺失价格。各城未知/不新鲜原因见cities/<id>/summary.json；完整但不满足底线才跳过，未知日期留空并剔除，不当作没有交易。",'',
        '保留原开盘左截断与城市日缺口，信号只称归档首次观测，不能证明真实开盘以来没有更早触发。日期以各城自身IANA时区解释，使用实际closedTime独占截止；旧slug日期消歧沿用源审计，不用endDate替代停盘。全部唯一赢家、原始价格和1小时面板特征均来自此前独立原始回放验证的资料。','',
        '## 规范要求、当前实现与尚未完成','',
        '当前实现为18城的统一研究列表与单一配置逐日回放，复用已验证特征，核对输入指纹和全部原始文件SHA256；亚洲7组重算与已有65¢网格一致，欧美11组与原结果一致。没有修改原报告、原研究指针或生产配置。固定日期和门槛，本次没有额外选参。','',
        '规范要求标准城市回测接入前端；本特殊实验不是本地10:00–17:00、5分钟checkpoint、60–85¢标准closed_time_full_archive.summary.json，因此前端注册尚未完成。未执行交易。缺失数据、开盘左截断、可成交盘口和费用/滑点验证尚未补齐；历史零输单不保证未来。','',
        '本次未重复全部原始价格回放，因60分钟历史特征未改变且已独立验证；只提高底线、冻结门槛并重新逐日筛选。未运行前端构建和全仓测试，因为未改应用代码。','',
        '## 复现与文件','', '`python3 scripts/consolidate_selected18_floor65.py`','',
        '[分区统一列表](city_list.csv) · [18城整体排序](overall_ranking.csv) · [亚洲调整比较](asia_floor_comparison.csv) · [单一配置逐日回放](selected_daily.csv) · [全部已知输单](selected_loss_cases.csv) · [摘要](summary.json) · [输入指纹](input_fingerprints.json) · [复核记录](validation.json)','']
    (OUT/'REPORT.md').write_text('\n'.join(lines))


if __name__=='__main__':main()
