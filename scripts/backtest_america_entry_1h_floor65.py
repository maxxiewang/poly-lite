#!/usr/bin/env python3
"""America-group 15-city price-only study: prior hour >=65c, entry 90–98c."""
import argparse
import json
import re
from collections import Counter
from concurrent.futures import ProcessPoolExecutor,as_completed

from backtest_asia_entry_1h_floor45 import ROOT,SOURCE,run_city
from backtest_europe_entry_1h_floor65 import complete_reports,read

OUT=ROOT/'output/weather/america_15_entry_1h_floor65_90_98'
IDS={24,25,26,28,29,30,31,32,33,34,35,36,37,38,47}


def catalog():
    ids={int(i) for i in re.findall(r"\{ id: (\d+),[^\n]*?region: 'america'",(ROOT/'next/app/weather/cities.ts').read_text())}-{27}
    assert ids==IDS
    result=[json.loads(p.read_text()) for p in (SOURCE/'cities').glob('*.json') if int(p.stem) in ids]
    assert len(result)==15
    return sorted(result,key=lambda c:c['city']['id'])


def write_report(s):
    fmt=lambda v:'—' if v is None else f'{v:+.4f}'
    excluded_decisions=Counter();affected_city_days=Counter()
    for c in s['cities']:
        rows=read(OUT/'cities'/str(c['city']['id'])/'entry_decisions.csv')
        excluded_decisions.update(r['reason'] for r in rows if r['status']=='excluded')
        affected_city_days.update(reason for day,reason in {(r['market_date'],r['reason']) for r in rows if r['status']=='excluded'})
    gaps=dict(excluded_decisions=dict(excluded_decisions),city_days_affected_by_each_reason_nonexclusive=dict(affected_city_days),
              archived_city_days=s['archived_city_days'],common_city_days=s['common_city_days'],
              excluded_from_common_city_days=s['archived_city_days']-s['common_city_days'])
    (OUT/'data_gap_audit.json').write_text(json.dumps(gaps,ensure_ascii=False,indent=2)+'\n')
    lines=['# 美洲区15城：前1小时一直≥65¢，90–98¢入场排序','',
        '沿用项目美洲分区，纽约排除。仅用价格决定入场，持有到结算，无止损；主表按各城累计代理USD最高配置排序，未强制历史零输单。','',
        f"15城×9门槛共135组，{s['archived_city_days']:,}个归档城市日、{s['price_points']:,}个原始返回点。每城固定9个门槛全部可判断的日期后比较，合计{s['common_city_days']:,}个共同城市日，{s['archived_city_days']-s['common_city_days']:,}个城市日未进入该共同样本。{s['positive_best_cities']}城的累计最高值为正；{s['zero_loss_cities']}城至少有一个历史零输单候选。",'',
        '## 各城累计最高配置','',
        '每笔固定名义1 USD，按共同样本累计显示价代理USD降序；同时列每笔平均。各城日期范围和有效机会不同，累计排序不代表未来城市优劣。“全部可观察”另列该单一配置在共同样本外可判断的日期，避免隐藏额外输单。','',
        '| 排名 | 城市 | 入场¢ | 共同笔数 | 共同输单 | 全部可观察笔数/输单 | 累计代理USD | 每笔平均USD | 全部可观察累计USD | 正收益门槛数/9 |',
        '|---:|---|---:|---:|---:|---|---:|---:|---:|---:|']
    for i,c in enumerate(s['cities'],1):
        r=c['selected_rule']
        lines.append(f"| {i} | [{c['city']['name_cn']}](cities/{c['city']['id']}/summary.json) | {r['threshold_cents']} | {r['trades']} | {r['losses']} | {r['own_trades']}/{r['own_losses']} | {fmt(r['total_stake_proxy_pnl_usd'])} | {fmt(r['mean_trade_proxy_usd'])} | {fmt(r['own_total_proxy_usd'])} | {c['positive_threshold_count']}/9 |")
    zero_selected=[c['city']['name_cn'] for c in s['cities'] if c['selected_rule']['historical_zero_loss_candidate']]
    lines += ['', '主表累计最高配置在共同样本与全部自身可观察日期均零输单：'+('、'.join(zero_selected) if zero_selected else '无')+'。','']
    for c in s['cities']:
        r=c['selected_rule']
        if r['own_losses']>r['losses']:
            lines.append(f"{c['city']['name_cn']}共同样本{r['trades']}笔/{r['losses']}输单，但全部自身可观察日期为{r['own_trades']}笔/{r['own_losses']}输单，额外输单保留在逐日决策和输单清单中。")
    lines += ['', '## 全135组整体排序','',
        '[grid.csv](grid.csv)将135组按累计代理USD降序排列。各城只选一个配置生成逐日回放；不能把同城不同门槛的交易叠加。','',
        '## 各城9门槛同日期对照','',
        '每格为累计代理USD（入场数/最终输单）。','',
        '| 城市 | '+' | '.join(f'{q}¢' for q in range(90,99))+' |','|---|'+'---:|'*9]
    for c in s['cities']:
        g={r['threshold_cents']:r for r in c['grid']}
        lines.append('| '+c['city']['name_cn']+' | '+' | '.join(f"{fmt(g[q]['total_stake_proxy_pnl_usd'])}（{g[q]['trades']}/{g[q]['losses']}）" for q in range(90,99))+' |')
    lines += ['', '## 历史零输单参考','',
        '仅列共同样本与该配置全部自身可观察日期均零输单、且共同样本有入场的候选。各城在这些候选中选累计代理USD最高的一组；不替换主表选定配置。','',
        '| 城市 | 入场¢ | 共同笔数 | 全部可观察笔数 | 输单 | 累计代理USD | 每笔平均USD |',
        '|---|---:|---:|---:|---:|---:|---:|']
    for r in s['zero_loss_city_best']:
        lines.append(f"| {r['city']} | {r['threshold_cents']} | {r['trades']} | {r['own_trades']} | 0 | {fmt(r['total_stake_proxy_pnl_usd'])} | {fmt(r['mean_trade_proxy_usd'])} |")
    missing=[c['city']['name_cn'] for c in s['cities'] if not c['zero_loss_thresholds']]
    lines += ['', '本组门槛中无上述零输单候选：'+('、'.join(missing) if missing else '无')+'。历史零输单是同一历史上筛选的结果，不保证未来零输单；未知日期不当作未交易或盈利。','',
        '## 覆盖、时区与数据缺口','',
        '| 城市 | IANA时区 | 归档开始 | 归档截至 | 归档日 | 共同日 | 剔除日 | 开盘左截断日 |',
        '|---|---|---|---|---:|---:|---:|---:|']
    for c in s['cities']:
        lines.append(f"| {c['city']['name_cn']} | {c['city']['timezone']} | {c['market_date_range']['start']} | {c['market_date_range']['end']} | {c['archived_days']} | {c['common_days']} | {c['excluded_from_common']} | {c['opening_left_censored_days']} |")
    lines += ['', '| 剔除原因 | 受影响城市日（原因间可重叠） | 门槛决策条数 |', '|---|---:|---:|']
    labels=dict(incomplete_or_stale_first_entry_panel='首次触发面板不完整或陈旧',incomplete_or_stale_1h_history='前1小时面板历史不足或陈旧',
                invalid_actual_closed_time='无有效实际closedTime',no_complete_fresh_panel='全程无完整新鲜面板',no_observed_threshold='归档未观测到该门槛')
    for reason,count in excluded_decisions.items():
        lines.append(f"| {labels.get(reason,reason)} | {affected_city_days[reason]} | {count:,} |")
    lines += ['',
        '原始价格为prices-history返回的时间戳序列，沿用现有分钟级归档、不伪造固定每分钟成交；历史条件每60秒取当时最近已知价格，完整互斥档位面板均要求陈旧≤300秒。温度档位保留原来的°C/°F与范围，65¢是YES价格底线。', '',
        '全部源文件核对SHA256，并核对事件发现清单与归档日期。daily_audit.csv、excluded_dates.csv和entry_decisions.csv保留每个日期与每门槛的失败原因：日期异常、无有效实际停盘时间、首次面板缺失/陈旧、未观测门槛、100¢拒绝入场或1小时历史不足等。未知收益留空；完整但不满足65¢底线才计跳过、收益0。', '',
        '归档开盘左截断未补齐，因此只称“归档首次观测触达”，不能证明真实开盘至归档之间没有更早触发。部分城市截至2026-09-14，其余至10-18～10-20，未延伸到今天；不把城市日缺口当作未交易。无年份旧slug按明确归档日期、元数据和发现清单消歧；实际监控与结算始终使用closedTime。','',
        '## 规范要求与当前实现','',
        '- 按用户本轮指定，从事件startDate/creationDate起含目标日前价格扫描，至实际closedTime之前；按各城自身IANA时区解释日期，处理美洲夏令时，不用运行机器时区或当地17:00截断。本轮为特殊入场实验。',
        '- 90–98¢每1¢各自寻找所有互斥档位的首次触发，不同门槛可能选择不同档位与时刻。首次即100¢不买；同刻多档触发为歧义，首次面板不完整或陈旧则剔除；首次不合格后不重试。',
        '- 对触发档位回看[入场−60分钟,入场)，60个每分钟采样点；每次完整面板均新鲜，且该档全部采样≥65¢才接受。入场点不用于修补过去，不用未来插值。每城日每规则至多一笔，不换档、不重入。',
        '- 接受后持有唯一赢家结算，无止损、无天气信息。固定名义1 USD，历史实际显示价p、结算值y，代理收益=y/p−1；p可跳过门槛，不能假定恰好按门槛价格买到。prices-history的p不是历史best ask、深度或VWAP，未含费用/滑点。',
        '- 全样本描述性统计，不拆训练/样本外集。每城固定9门槛共同可判断日期，按累计代理USD选一组，同时给每笔平均；另列单一配置全部自身可观察日期的交易与输单，防止共同样本遗漏被忽略。', '',
        '## 尚未完成','',
        '现有价格缺口与开盘左截断未补齐；缺少历史可成交盘口、深度、费用、滑点及实时执行验证。不能据历史参数最优或历史零输单作未来盈利承诺。','',
        '本轮离线实验与排序已生成。前端注册未完成：本特殊65¢历史底线、90–98¢入场结果不是规范要求的本地10:00–17:00、5分钟checkpoint、60–85¢标准closed_time_full_archive.summary.json，未接入标准城市回测网格。未修改生产配置、下单或应用代码；未运行前端构建和全仓测试，因本轮只涉及离线研究脚本与输出。','',
        '## 复现与验证','',
        '`python3 scripts/backtest_america_entry_1h_floor65.py --workers 3`；已完成城市回放时，`--report-only`重新汇总报表。','',
        '`python3 scripts/validate_america_entry_1h_floor65.py --workers 3`：独立原始更新流复核所有源文件、城市日期、首次触发、60个历史面板、实际closedTime、唯一赢家、代理金额、共同日期、全部135组排序与单一配置逐日回放。','',
        '离线测试命令：`python3 -m unittest discover -s scripts -p "test_*entry_1h_floor*.py"`；相关入场稳定性、扫尾与审计回归测试另外运行。验证结果见validation.json，测试与格式检查结果另见checks.json。','',
        '[15城排序](city_ranking.csv) · [135组整体排序](grid.csv) · [最佳零输单参考](zero_loss_city_best.csv) · [全部零输单候选](zero_loss_candidates.csv) · [单一配置逐日回放](selected_daily.csv) · [选定配置全部已知输单](selected_loss_cases.csv) · [数据缺口](data_gap_audit.json) · [摘要](summary.json) · [研究配置](research_configuration.json) · [独立复核](validation.json) · [测试检查](checks.json)','']
    vpath=OUT/'validation.json'
    if vpath.exists():
        v=json.loads(vpath.read_text())
        if v.get('passed'):lines += [f"独立复核通过：{v['cities']}城、{v['source_files_sha256_checked']:,}个源文件、{v['decision_rows']:,}条决策、{v['rules']}组规则。",'']
    (OUT/'REPORT.md').write_text('\n'.join(lines))


def main():
    p=argparse.ArgumentParser();p.add_argument('--workers',type=int,default=3);p.add_argument('--report-only',action='store_true');args=p.parse_args()
    inventories=catalog()
    if not args.report_only:
        with ProcessPoolExecutor(max_workers=args.workers) as pool:
            jobs=[pool.submit(run_city,c,65,OUT) for c in inventories]
            for job in as_completed(jobs):job.result()
    s=complete_reports(output=OUT,inventories=inventories,region='america',excluded_city_ids=[27],report_writer=write_report)
    print(json.dumps({k:s[k] for k in ['city_count','archived_city_days','common_city_days','price_points','positive_best_cities','zero_loss_cities','selected_common_trades','selected_common_losses','selected_own_losses']},ensure_ascii=False))


if __name__=='__main__':main()
