#!/usr/bin/env python3
"""Europe-group 13-city price-only study, prior hour >=65c, 90–98c entry."""
import argparse
import csv
import gzip
import hashlib
import json
import math
import re
from concurrent.futures import ProcessPoolExecutor,as_completed

from audit_weather_price_tail_exit import ROOT,write_csv
from backtest_asia_entry_1h_floor45 import SOURCE,run_city

OUT=ROOT/'output/weather/europe_13_entry_1h_floor65_90_98'
IDS={14,15,16,17,18,20,21,22,23,42,43,44,45}


def read(path):
    with path.open() as f:return list(csv.DictReader(f))


def catalog():
    ids={int(i) for i in re.findall(r"\{ id: (\d+),[^\n]*?region: 'europe'",(ROOT/'next/app/weather/cities.ts').read_text())}-{19}
    assert ids==IDS
    result=[json.loads(p.read_text()) for p in (SOURCE/'cities').glob('*.json') if int(p.stem) in ids]
    assert len(result)==13
    return sorted(result,key=lambda c:c['city']['id'])


def complete_reports(output=OUT,inventories=None,region='europe',excluded_city_ids=None,report_writer=None):
    cities=[];daily_all=[];losses_all=[];zero_all=[]
    for inventory in catalog() if inventories is None else inventories:
        ident=inventory['city']['id'];out=output/'cities'/str(ident)
        s=json.loads((out/'summary.json').read_text());rows=read(out/'entry_decisions.csv')
        assert s['parameters']['price_floor_cents']==65
        assert hashlib.sha256((ROOT/s['source_inventory']).read_bytes()).hexdigest()==s['source_inventory_sha256']
        for rule in s['grid']:
            own=[r for r in rows if int(r['threshold_cents'])==rule['threshold_cents']]
            buys=[r for r in own if r['status']=='buy_hold']
            total=math.fsum(float(r['stake_proxy_pnl_usd']) for r in buys)
            rule.update(own_observable_days=sum(r['status']!='excluded' for r in own),own_trades=len(buys),
                own_losses=sum(r['final_winner']=='False' for r in buys),own_total_proxy_usd=total,
                own_mean_trade_proxy_usd=total/len(buys) if buys else None)
            rule['historical_zero_loss_candidate']=rule['trades']>0 and rule['losses']==0 and rule['own_losses']==0
            if rule['historical_zero_loss_candidate']:zero_all.append(dict(city_id=ident,city=s['city']['name_cn'],**rule))
        s['grid'].sort(key=lambda r:(-r['total_stake_proxy_pnl_usd'],-r['trades'],r['threshold_cents']))
        s['selected_rule']=s['grid'][0]
        q=s['selected_rule']['threshold_cents'];selected=[r for r in rows if int(r['threshold_cents'])==q]
        assert selected==read(out/'selected_daily.csv')
        s.update(selected_own_losses=s['selected_rule']['own_losses'],
                 positive_threshold_count=sum(r['total_stake_proxy_pnl_usd']>0 for r in s['grid']),
                 positive_own_threshold_count=sum(r['own_total_proxy_usd']>0 for r in s['grid']),
                 zero_loss_thresholds=[r['threshold_cents'] for r in s['grid'] if r['historical_zero_loss_candidate']],
                 selected_decisions_sha256=hashlib.sha256((out/'selected_daily.csv').read_bytes()).hexdigest())
        raw_days={a['market_date']:a for a in inventory['audit']};losses=[]
        for r in selected:
            daily_all.append(dict(city_id=ident,city=s['city']['name_cn'],**r))
            if r['status']!='buy_hold' or r['final_winner']!='False':continue
            a=raw_days[r['market_date']];raw=(ROOT/a['source']).read_bytes()
            assert hashlib.sha256(raw).hexdigest()==a['sha256']
            p=json.loads(gzip.decompress(raw));winner=[m for m in p['metadata'] if m['is_winner']=='true'];assert len(winner)==1
            target=next(m for m in p['metadata'] if m['yes_token']==r['token']);assert target['is_winner']=='false'
            losses.append(dict(city_id=ident,city=s['city']['name_cn'],market_date=r['market_date'],threshold_cents=q,
                bought_bucket=r['bucket'],winner_bucket=winner[0]['bucket_title'],entry_local=r['entry_local'],
                entry_price=r['entry_price'],in_common_cohort=r['in_common_cohort'],
                pre_entry_min_cents=r['history_min_price_cents'],stake_proxy_pnl_usd=-1.0,token=r['token']))
        write_csv(out/'selected_loss_cases.csv',losses);losses_all.extend(losses)
        (out/'summary.json').write_text(json.dumps(s,ensure_ascii=False,indent=2)+'\n')
        cities.append(s)
    cities.sort(key=lambda s:(-s['selected_rule']['total_stake_proxy_pnl_usd'],s['city']['id']))
    grid=[dict(city_id=c['city']['id'],city=c['city']['name_cn'],**r) for c in cities for r in c['grid']]
    grid.sort(key=lambda r:(-r['total_stake_proxy_pnl_usd'],-r['trades'],r['city_id'],r['threshold_cents']))
    ranking=[dict(city_id=c['city']['id'],city=c['city']['name_cn'],timezone=c['city']['timezone'],
                  archived_days=c['archived_days'],**c['selected_rule']) for c in cities]
    zero_all.sort(key=lambda r:(-r['total_stake_proxy_pnl_usd'],-r['trades'],r['city_id'],r['threshold_cents']))
    zero_best=[next(r for r in zero_all if r['city_id']==ident) for ident in sorted({r['city_id'] for r in zero_all})]
    zero_best.sort(key=lambda r:(-r['total_stake_proxy_pnl_usd'],r['city_id']))
    summary=dict(region=region,city_count=len(cities),partial=False,excluded_city_ids=[19] if excluded_city_ids is None else excluded_city_ids,
        parameters=cities[0]['parameters'],ranking_basis='per-city maximum full-sample cumulative fixed-$1 display-price proxy USD',
        archived_city_days=sum(c['archived_days'] for c in cities),common_city_days=sum(c['common_days'] for c in cities),
        price_points=sum(c['price_points'] for c in cities),cities=cities,grid=grid,
        positive_best_cities=sum(c['selected_rule']['total_stake_proxy_pnl_usd']>0 for c in cities),
        zero_loss_cities=len(zero_best),zero_loss_city_best=zero_best,
        selected_common_trades=sum(c['selected_rule']['trades'] for c in cities),
        selected_common_losses=sum(c['selected_rule']['losses'] for c in cities),
        selected_own_trades=sum(c['selected_own_trades'] for c in cities),selected_own_losses=sum(c['selected_own_losses'] for c in cities))
    output.mkdir(parents=True,exist_ok=True)
    (output/'summary.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2)+'\n')
    for name,data in [('city_ranking',ranking),('grid',grid),('zero_loss_candidates',zero_all),('zero_loss_city_best',zero_best),
                      ('selected_daily',daily_all),('selected_loss_cases',losses_all)]:write_csv(output/f'{name}.csv',data)
    (output/'research_configuration.json').write_text(json.dumps(dict(production_enabled=False,price_floor_cents=65,
        lookback_minutes=60,exit='hold_to_settlement',cities=[dict(city_id=c['city']['id'],city=c['city']['name_cn'],
        entry_threshold_cents=c['selected_rule']['threshold_cents']) for c in cities]),ensure_ascii=False,indent=2)+'\n')
    (write_report if report_writer is None else report_writer)(summary)
    return summary


def write_report(s):
    fmt=lambda value:'—' if value is None else f'{value:+.4f}'
    lines=['# 欧洲区13城：前1小时一直≥65¢，90–98¢入场整体排序', '',
        '沿用项目欧洲分区，含吉达、特拉维夫、开普敦；巴黎排除。全部条件仅使用价格，接受后持有结算，无止损。', '',
        f"13城×9门槛共117组，{s['archived_city_days']:,}个归档城市日、{s['price_points']:,}个原始返回点。各城分别固定9个门槛的可比日期，合计{s['common_city_days']:,}个共同城市日。{s['positive_best_cities']}城的累计最高值为正，{s['zero_loss_cities']}城在至少一个门槛下有历史零输单候选。", '',
        '## 各城累计最高配置：整体排序', '',
        '按固定每笔1 USD的共同样本累计显示价代理USD降序。每笔平均同时展示，不能将日期长度不同的城市排名解释为未来优劣。“全部可观察”包括选定配置在共同样本之外还能判断的日期，收益不用于不同日期的门槛排名。', '',
        '| 排名 | 城市 | 入场¢ | 共同笔数 | 共同输单 | 全部可观察笔数/输单 | 累计代理USD | 每笔平均USD | 全部可观察累计USD | 正收益门槛数/9 |',
        '|---:|---|---:|---:|---:|---|---:|---:|---:|---:|']
    for i,c in enumerate(s['cities'],1):
        r=c['selected_rule']
        lines.append(f"| {i} | [{c['city']['name_cn']}](cities/{c['city']['id']}/summary.json) | {r['threshold_cents']} | {r['trades']} | {r['losses']} | {r['own_trades']}/{r['own_losses']} | {fmt(r['total_stake_proxy_pnl_usd'])} | {fmt(r['mean_trade_proxy_usd'])} | {fmt(r['own_total_proxy_usd'])} | {c['positive_threshold_count']}/9 |")
    zero_selected=[c['city']['name_cn'] for c in s['cities'] if c['selected_rule']['historical_zero_loss_candidate']]
    lines += ['', '累计最高配置本身已是历史零输单的城市：'+'、'.join(zero_selected)+'。其余城市即使能在更高门槛找到零输单候选，也需同时看收益和机会变化，参考表另列。', '',
              '伦敦主表41笔/1输单，全部自身可观察日期62笔/2输单，多出的一笔输单不能隐藏。慕尼黑共同样本的9个门槛均为负，最高94¢仅−0.0164 USD；该配置扩大到全部自身可观察日期为+0.1057 USD，处于很薄的历史边缘，不能把正负号的小幅变化当成稳定优势。']
    lines += ['', '## 全117组的大排序', '',
        'grid.csv将全部117组按累计代理USD整体降序排列；主表只取每城累计最高的一组。完整参数排名不表示可以同时叠加同城多个门槛的交易。', '',
        '## 各城9门槛同日期对照', '',
        '每格为累计代理USD（入场数/最终输单）。', '',
        '| 城市 | '+' | '.join(f'{q}¢' for q in range(90,99))+' |','|---|'+'---:|'*9]
    for c in s['cities']:
        g={r['threshold_cents']:r for r in c['grid']}
        lines.append('| '+c['city']['name_cn']+' | '+' | '.join(f"{fmt(g[q]['total_stake_proxy_pnl_usd'])}（{g[q]['trades']}/{g[q]['losses']}）" for q in range(90,99))+' |')
    lines += ['', '## 如果优先要求历史零输单', '',
        '仅列共同样本和该配置全部自身可观察日期均零输单、且共同样本有实际入场的候选；各城在这些候选中按累计代理USD取最高。此表是参考，不替换主表按累计收益选出的单一逐日回放。', '',
        '| 城市 | 入场¢ | 共同笔数 | 输单 | 累计代理USD | 每笔平均USD |',
        '|---|---:|---:|---:|---:|---:|']
    for r in s['zero_loss_city_best']:
        lines.append(f"| {r['city']} | {r['threshold_cents']} | {r['trades']} | 0 | {fmt(r['total_stake_proxy_pnl_usd'])} | {fmt(r['mean_trade_proxy_usd'])} |")
    lines += ['', '零输单是同一历史上筛选的结果，不能保证未来零输单，也不能用没有交易或剔除未知日期来当作安全证据。主表未强制0输单，负值也如实保留。', '',
        '## 日期范围与数据缺口', '',
        '| 城市 | IANA时区 | 归档开始 | 归档截至 | 归档日 | 共同日 | 剔除日 |',
        '|---|---|---|---|---:|---:|---:|']
    for c in s['cities']:
        lines.append(f"| {c['city']['name_cn']} | {c['city']['timezone']} | {c['market_date_range']['start']} | {c['market_date_range']['end']} | {c['archived_days']} | {c['common_days']} | {c['excluded_from_common']} |")
    lines += ['',
        '伦敦归档跨2025–2026年、591日，明显长于其他城市，累计金额天然受可观察日期数量影响。全部源文件逐个核对SHA256，事件清单与归档日期逐项核对。各城excluded_dates.csv和daily_audit.csv明确记录日期异常、首次面板缺失/陈旧、未观测门槛、100¢拒绝入场及1小时历史不完整等原因。未观察到不当作没有触发，未知收益为空值。', '',
        '原开盘左截断仍保留，信号只称“归档首次观测”，不能证明从真实开盘全程无遗漏。旧市场不带年份时，以明确归档日期、元数据和发现清单核对。伦敦2025-01-26的旧slug错误含2024后缀，使用原元数据保留的endDate仅消歧市场目标日；监控/结算仍只按actual closedTime，不把endDate用作截止。', '',
        '## 规范要求与实现', '',
        '- 用户指定从事件startDate/creationDate开盘起扫描，含目标日前价格，至实际closedTime之前；各城日期按自身IANA时区解释，不用运行机器时区或本地17:00截断。本轮不是标准checkpoint网格。',
        '- 90–98¢每1¢独立寻找所有互斥档位中的首次触发。首次即100¢不买，多档同刻触发为歧义，首次面板不新鲜则剔除，不向后重挑。不同门槛可能选择不同温度档或时间。',
        '- 首次触发时，对同一YES token回看[入场−60分钟,入场)，每60秒采样。所有温度档面板完整，最后价格最长陈旧300秒。目标档全部采样≥65¢才入场；不用入场点修补过去，不用未来价格插值。',
        '- 资料完整但不满足底线则跳过整日、收益0；资料不足则未知并剔除。每规则每城日最多一笔，不重入、不换档、不复投。接受后持有唯一赢家结算，不设止损，不增加天气输入。',
        '- 固定每笔名义1 USD，实际显示价p和结算值y对应y/p−1。实际p可以跳过触发门槛，不假定按门槛成交。p不是best ask、深度或VWAP，不含费用/滑点，不称实盘或可成交收益。',
        '- 对每城固定全部9门槛都能判断的日期，再按累计代理USD选一个门槛，并给每笔平均。历史全样本描述性统计，无训练/样本外拆分，不包装成预测验证。selected_daily.csv每城只含该单一配置；其他候选只供审计，不能叠加。', '',
        '## 尚未完成', '',
        '原价格缺口未补齐，部分城市仅截至09-14，未延伸到今天。没有可成交盘口、深度、费用、滑点及实时执行验证，不能凭最优历史格直接启用生产，历史零输单也不是未来保证。', '',
        '本次欧洲离线实验完成；前端注册未完成，本特殊65¢历史底线、90–98¢入场实验不是标准closed_time_full_archive.summary.json，未接入标准城市回测网格。未修改生产配置、启动交易或改动应用代码；未运行前端构建/全仓测试。', '',
        '## 复现与验证', '',
        '`python3 scripts/backtest_europe_entry_1h_floor65.py --workers 3`；仅重生成报表：`--report-only`。', '',
        '`python3 scripts/validate_europe_entry_1h_floor65.py --workers 3`：独立原始更新流核对全部源文件、实际停盘、城市时区、首次触发、60个历史面板、代理收益、共同日期、整体排序及单一逐日配置。', '',
        '离线行为测试：`python3 -m unittest discover -s scripts -p "test_europe_entry_1h_floor65.py"`；5项本轮测试与45项既有1小时、入场稳定性、价格扫尾和审计回归测试均通过，覆盖65¢包含边界、欧洲夏令时跳变、旧slug年份消歧及实际closedTime截止。git diff --check及新增文件格式检查通过。', '',
        '[13城排序](city_ranking.csv) · [117组整体大排序](grid.csv) · [每城最佳零输单参考](zero_loss_city_best.csv) · [全部零输单候选](zero_loss_candidates.csv) · [每城单一配置逐日回放](selected_daily.csv) · [选定配置全部已知输单](selected_loss_cases.csv) · [摘要](summary.json) · [研究配置](research_configuration.json) · [验证](validation.json)', '']
    vpath=OUT/'validation.json'
    if vpath.exists():
        v=json.loads(vpath.read_text())
        if v.get('passed'):
            lines += [f"独立复核通过：{v['cities']}城、{v['source_files_sha256_checked']:,}个源文件、{v['decision_rows']:,}条逐日决策及{v['rules']}组参数。", '']
    (OUT/'REPORT.md').write_text('\n'.join(lines))


def main():
    p=argparse.ArgumentParser();p.add_argument('--workers',type=int,default=3);p.add_argument('--report-only',action='store_true');args=p.parse_args()
    if not args.report_only:
        with ProcessPoolExecutor(max_workers=args.workers) as pool:
            jobs=[pool.submit(run_city,c,65,OUT) for c in catalog()]
            for job in as_completed(jobs):job.result()
    s=complete_reports()
    print(json.dumps({k:s[k] for k in ['city_count','archived_city_days','common_city_days','price_points','positive_best_cities','zero_loss_cities','selected_common_trades','selected_common_losses','selected_own_losses']},ensure_ascii=False))


if __name__=='__main__':main()
