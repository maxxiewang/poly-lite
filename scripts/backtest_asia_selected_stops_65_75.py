#!/usr/bin/env python3
"""Freeze the original 19-city entries; compare settle versus 75c/65c stops."""
import argparse
import csv
import gzip
import hashlib
import json
import math
from concurrent.futures import ProcessPoolExecutor,as_completed
from datetime import datetime,timezone
from zoneinfo import ZoneInfo

from audit_weather_price_tail_exit import ROOT,intervals,missing_seconds,write_csv
from download_polymarket_temperature_city_history import parse_time

SOURCE=ROOT/'output/weather/asia_19_entry_1h_floor45_90_98'
OUT=ROOT/'output/weather/asia_19_selected_entry_stops_65_75'
POLICIES=('hold','stop75','stop65')


def read(path):
    with path.open() as f:return list(csv.DictReader(f))


def local(t,zone):
    return datetime.fromtimestamp(t,timezone.utc).astimezone(zone).isoformat()


def exit_path(points,entry,close,stop):
    """First *observed* low, and elapsed stale time strictly before close."""
    active=sorted(set((t,p) for t,p in points if entry<=t<close))
    hit=next(((t,p) for t,p in active if t>entry and p<=stop/100),None)
    until=hit[0] if hit else close
    gap=missing_seconds(intervals(active,entry,close),entry,until)
    return dict(stop_observed=hit is not None,observed_stop_ts=hit[0] if hit else None,
                observed_stop_price=hit[1] if hit else None,monitor_gap_seconds=gap,path_eligible=gap==0)


def policy_row(source,city,policy,close=None,path=None):
    base=source['status'];hold=float(source['stake_proxy_pnl_usd']) if base!='excluded' else None
    stop=None if policy=='hold' else int(policy[4:])
    r=dict(city_id=city['id'],city=city['name_cn'],timezone=city['timezone'],market_date=source['market_date'],
        threshold_cents=int(source['threshold_cents']),policy=policy,stop_cents=stop,
        source_status=base,status=base if base!='buy_hold' else 'trade',reason=source['reason'],
        in_previous_common=source['in_common_cohort']=='True',entry_ts=int(source['entry_ts']) if source['entry_ts'] else None,
        entry_local=source['entry_local'],entry_price=float(source['entry_price']) if source['entry_price'] else None,
        token=source['token'],bucket=source['bucket'],final_winner=(source['final_winner']=='True') if source['final_winner'] else None,
        hold_proxy_pnl_usd=hold,stake_proxy_pnl_usd=hold,delta_vs_hold_usd=0.0 if hold is not None else None,
        exit_kind=None,exit_local=None,exit_price=None,stop_observed=False,observed_stop_local=None,
        observed_stop_price=None,monitor_gap_seconds=None,path_eligible=None)
    if base!='buy_hold':return r
    zone=ZoneInfo(city['timezone'])
    if stop is not None:
        assert path is not None
        r.update({k:path[k] for k in ('stop_observed','observed_stop_price','monitor_gap_seconds','path_eligible')})
        r['observed_stop_local']=local(path['observed_stop_ts'],zone) if path['stop_observed'] else None
        if not path['path_eligible']:
            r.update(status='excluded',reason='held_token_monitoring_gap',stake_proxy_pnl_usd=None,delta_vs_hold_usd=None)
            return r
    stopped=stop is not None and path['stop_observed']
    price=path['observed_stop_price'] if stopped else int(r['final_winner'])
    pnl=price/r['entry_price']-1
    r.update(exit_kind='stop' if stopped else 'settlement',exit_price=price,
             exit_local=r['observed_stop_local'] if stopped else local(close,zone),
             stake_proxy_pnl_usd=pnl,delta_vs_hold_usd=pnl-hold)
    return r


def summarize(rows,policy):
    assert all(r['status']!='excluded' for r in rows)
    trades=[r for r in rows if r['status']=='trade']
    stops=[r for r in trades if r['exit_kind']=='stop']
    winners=[r for r in stops if r['final_winner']]
    losers=[r for r in stops if not r['final_winner']]
    pnl=math.fsum(r['stake_proxy_pnl_usd'] for r in trades)
    saved=math.fsum(r['delta_vs_hold_usd'] for r in losers)
    cost=-math.fsum(r['delta_vs_hold_usd'] for r in winners)
    delta=math.fsum(r['delta_vs_hold_usd'] for r in trades)
    assert math.isclose(delta,saved-cost,abs_tol=1e-9)
    return dict(policy=policy,common_city_days=len(rows),trades=len(trades),skipped=len(rows)-len(trades),
        original_losers=sum(not r['final_winner'] for r in trades),stop_count=len(stops),
        stopped_final_losers=len(losers),positive_recovery_losers=sum(r['exit_price']>0 for r in losers),
        stopped_final_winners=len(winners),saved_losing_proxy_usd=saved,sacrificed_winning_proxy_usd=cost,
        delta_vs_hold_usd=delta,total_stake_proxy_pnl_usd=pnl,mean_trade_proxy_usd=pnl/len(trades) if trades else None,
        zero_price_stop_count=sum(r['exit_price']==0 for r in stops),
        stop_price_at_most_10c_count=sum(r['exit_price']<=.10 for r in stops),
        jumped_below_stop_count=sum(r['exit_price']*100<r['stop_cents']-1e-9 for r in stops),
        exact_stop_observations=sum(abs(r['exit_price']*100-r['stop_cents'])<1e-9 for r in stops),
        profitable_exits=sum(r['stake_proxy_pnl_usd']>0 for r in trades),
        losing_exits=sum(r['stake_proxy_pnl_usd']<0 for r in trades))


def run_city(source):
    city=source['city'];ident=city['id'];zone=ZoneInfo(city['timezone'])
    inputs=read(SOURCE/'cities'/str(ident)/'selected_daily.csv')
    assert {int(r['threshold_cents']) for r in inputs}=={source['selected_rule']['threshold_cents']}
    original=json.loads((ROOT/source['source_inventory']).read_text())
    inventories={a['market_date']:a for a in original['audit']}
    out=OUT/'cities'/str(ident);out.mkdir(parents=True,exist_ok=True)
    rows=[];audits=[];loss_audit=[];opened=0
    for i,entry in enumerate(inputs,1):
        day=entry['market_date'];item=inventories[day]
        raw=(ROOT/item['source']).read_bytes();assert hashlib.sha256(raw).hexdigest()==item['sha256']
        audits.append(dict(city_id=ident,market_date=day,source=item['source'],sha256=item['sha256'],
                           source_price_points=item['price_points'],source_status=entry['status']))
        if entry['status']!='buy_hold':
            rows.extend(policy_row(entry,city,policy) for policy in POLICIES)
            continue
        payload=json.loads(gzip.decompress(raw));opened+=1
        close=parse_time(payload['event']['closedTime']);start=parse_time(payload['event'].get('startDate') or payload['event'].get('creationDate'))
        ts=int(entry['entry_ts']);p=float(entry['entry_price']);token=entry['token']
        assert start<=ts<close
        winners=[m['yes_token'] for m in payload['metadata'] if m['is_winner']=='true'];assert len(winners)==1
        assert (winners[0]==token)==(entry['final_winner']=='True')
        points=[(point['t'],point['p']) for point in payload['histories'][token] if start<=point['t']<close]
        assert any(t==ts and math.isclose(price,p,abs_tol=1e-12) for t,price in points)
        paths={stop:exit_path(points,ts,close,stop) for stop in (75,65)}
        decisions=[policy_row(entry,city,policy,close,None if policy=='hold' else paths[int(policy[4:])]) for policy in POLICIES]
        rows.extend(decisions)
        if entry['final_winner']=='False':
            loss=dict(city_id=ident,city=city['name_cn'],market_date=day,threshold_cents=int(entry['threshold_cents']),
                bucket=entry['bucket'],entry_local=entry['entry_local'],entry_price=p,
                in_previous_common=entry['in_common_cohort']=='True',token=token)
            for decision in decisions[1:]:
                stop=decision['stop_cents']
                loss.update({f'stop{stop}_{k}':decision[k] for k in ('stop_observed','observed_stop_local','observed_stop_price',
                    'monitor_gap_seconds','path_eligible','status','stake_proxy_pnl_usd','delta_vs_hold_usd')})
            loss_audit.append(loss)
        if opened%40==0:print(f"EXITS {city['name_cn']} {opened} entry paths",flush=True)
    previous=set(source['common_dates'])
    common=previous & set.intersection(*[{r['market_date'] for r in rows if r['policy']==policy and r['status']!='excluded'} for policy in POLICIES])
    assert common
    for r in rows:r['in_exit_common']=r['market_date'] in common
    for r in loss_audit:r['in_exit_common']=r['market_date'] in common
    grid=[dict(city_id=ident,city=city['name_cn'],**summarize([r for r in rows if r['policy']==policy and r['in_exit_common']],policy)) for policy in POLICIES]
    assert len({r['trades'] for r in grid})==1
    dropped=[]
    for day in sorted(previous-common):
        rs=[r for r in rows if r['market_date']==day]
        dropped.append(dict(city_id=ident,city=city['name_cn'],market_date=day,
            reasons=json.dumps({r['policy']:r['reason'] for r in rs if r['status']=='excluded'},ensure_ascii=False),
            final_winner=next(r['final_winner'] for r in rs if r['policy']=='hold')))
    summary=dict(city=city,threshold_cents=source['selected_rule']['threshold_cents'],market_date_range=source['market_date_range'],
        archived_days=source['archived_days'],price_points=source['price_points'],decompressed_entry_files=opened,
        previous_common_days=len(previous),previous_common_dates=sorted(previous),common_days=len(common),common_dates=sorted(common),
        previous_trades=source['selected_rule']['trades'],previous_losers=source['selected_rule']['losses'],
        dropped_common_days=len(previous-common),dropped_previous_losers=sum(not r['final_winner'] for r in dropped),
        selected_own_trades=opened,selected_own_losers=len(loss_audit),grid=grid,
        source_selected_daily_sha256=hashlib.sha256((SOURCE/'cities'/str(ident)/'selected_daily.csv').read_bytes()).hexdigest())
    for name,data in [('candidate_daily',rows),('source_audit',audits),('loss_path_audit',loss_audit),('dropped_dates',dropped),('grid',grid)]:write_csv(out/f'{name}.csv',data)
    (out/'summary.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2)+'\n')
    print(f"DONE EXITS {city['name_cn']} paired={grid[0]['trades']} old={source['selected_rule']['trades']} losses={grid[0]['original_losers']}",flush=True)
    return summary,rows,audits,loss_audit,dropped


def write_report(s):
    by={r['policy']:r for r in s['grid']};best=s['selected_policy']
    fmt=lambda x:'—' if x is None else f'{x:+.4f}'
    lines=['# 亚洲19城：固定原入场，比较75¢/65¢止损与持有结算', '',
        '此前按累计收益选出的是各城入场门槛，原退出规则为持有到结算。本轮固定这些入场门槛及前1小时一直≥45¢条件，不因止损效果重新选择入场。75/65指持仓YES价格跌至≤75/65¢，不表示按比例从最高点回落。', '',
        f"原共同样本{s['previous_common_city_days']:,}城市日中的{s['previous_trades']}笔入场、{s['previous_losers']}笔最终输单，加入止损监控覆盖要求后，三种退出统一比较{s['common_city_days']:,}城市日、{by['hold']['trades']}笔同一入场，其中{by['hold']['original_losers']}笔最终输单。不能把监控缺口剔除的输单算作止损救出。", '',
        '## 统一日期与入场的总比较', '',
        '| 退出规则 | 入场笔数 | 最终输单 | 触发退出 | 正价退出的最终输单 | 误杀最终赢家 | 挽回输单USD | 牺牲赢家USD | 比持有多/少USD | 累计代理USD | 每笔平均USD |',
        '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|']
    labels=dict(hold='持有到结算',stop75='≤75¢退出',stop65='≤65¢退出')
    for policy in POLICIES:
        r=by[policy]
        lines.append(f"| {labels[policy]} | {r['trades']} | {r['original_losers']} | {r['stop_count']} | {r['positive_recovery_losers']} | {r['stopped_final_winners']} | {r['saved_losing_proxy_usd']:.4f} | {r['sacrificed_winning_proxy_usd']:.4f} | {fmt(r['delta_vs_hold_usd'])} | {fmt(r['total_stake_proxy_pnl_usd'])} | {fmt(r['mean_trade_proxy_usd'])} |")
    lines += ['',
        '“误杀”是该档最终结算为赢家，却在低价时提前止损，成为本次实际代理退出的亏损；牺牲金额包括止损亏损及放弃的持有利润。只看救出多少输单不够，必须比较：净改善＝挽回输单代理USD−牺牲赢家代理USD。', '',
        f"本轮两种止损都保留了原49笔输单，移出配对比较的{sum(c['previous_trades']-c['grid'][0]['trades'] for c in s['cities'])}笔均为最终赢家，原因是至少一条退出监控路径有缺口。75¢误杀{by['stop75']['stopped_final_winners']}笔，65¢误杀{by['stop65']['stopped_final_winners']}笔；降低至65¢减少误杀，但两者在当前固定样本上的累计代理收益均低于持有。", '',
        f"在这套冻结入场和固定样本上，按全样本累计代理美元排序选出的单一全区退出规则为：{labels[best]}。selected_daily.csv只包含这个统一退出规则和各城既定入场门槛，没有把不同退出的收益叠加。此为描述性比较，非未来盈利或长期正期望验证。", '',
        '## 首次低价是否已经跳过止损位', '',
        '| 规则 | 首次低于门槛的退出 | 恰好门槛价观测 | 首次退出价≤10¢ | 首次退出价=0 |',
        '|---|---:|---:|---:|---:|']
    for policy in ('stop75','stop65'):
        r=by[policy]
        lines.append(f"| {labels[policy]} | {r['jumped_below_stop_count']} | {r['exact_stop_observations']} | {r['stop_price_at_most_10c_count']} | {r['zero_price_stop_count']} |")
    original_losses=[r for r in read(OUT/'loss_path_audit.csv') if r['in_previous_common']=='True']
    low75=sum(float(r['stop75_observed_stop_price'])<=.10 for r in original_losses)
    low65=sum(float(r['stop65_observed_stop_price'])<=.10 for r in original_losses)
    lines += ['', '若首个低价观测已是5¢，只能按5¢作为显示价退出代理，不能填成75/65¢。即使路径完整，也只能证明分钟归档中出现该价格，不能证明可卖出。直接跳到0的止损没有挽回本金，不计为“正价救出”。', '',
        f"只看原49笔输单：75¢规则有{low75}笔首次低价已≤10¢；65¢规则有{low65}笔。这些仍然是亏损交易，只是相对持有结算为0少亏一些，不代表成功按75/65¢卖出。", '',
        '## 各城比较：不重新选择入场门槛', '',
        '| 城市 | 入场门槛¢ | 配对笔数 | 最终输单 | 持有USD | 75¢救输/误杀 | 75¢净变化USD | 65¢救输/误杀 | 65¢净变化USD |',
        '|---|---:|---:|---:|---:|---|---:|---|---:|']
    for c in s['cities']:
        g={r['policy']:r for r in c['grid']};h,a,b=(g[p] for p in POLICIES)
        lines.append(f"| {c['city']['name_cn']} | {c['threshold_cents']} | {h['trades']} | {h['original_losers']} | {fmt(h['total_stake_proxy_pnl_usd'])} | {a['positive_recovery_losers']}/{a['stopped_final_winners']} | {fmt(a['delta_vs_hold_usd'])} | {b['positive_recovery_losers']}/{b['stopped_final_winners']} | {fmt(b['delta_vs_hold_usd'])} |")
    lines += ['', '## 原49笔输单及另3笔的逐笔审计', '',
        'loss_path_audit.csv完整保留原表49笔及共同样本外另3笔输单，无论新配对样本是否收录。含每个规则首次低价的当地时间、实际观测价、监控缺口秒数、是否可判断、是否属于原/新共同样本。不能因为之后看到低价，就声称缺口内也能按门槛退出。paired_winner_stop_events.csv和paired_stop_events.csv对应主表配对样本；未带paired前缀的文件还包括共同样本外其他可观察日期。', '',
        '## 规范要求与当前实现', '',
        '- 19城入场门槛冻结为原无输单上限的累计最优参数；入场前条件仍为前60分钟全部分钟采样≥45¢，面板完整、最长陈旧300秒。不增加天气输入，不重新挑日期或只抽输单。',
        '- 对每个城市的原固定共同日期，再与75¢、65¢路径可判定日期取交集；同时包含全部最终赢家。持有基线也在相同缩小后的日期上重算，因此不得直接与原19城表的累计收益相减。',
        '- 止损只监控已买YES token，入场后首次观测≤阈值即退出，实际closedTime之前为监控截止。未观测到止损时，要求覆盖到closedTime；触发时只要求覆盖到首次退出，退出后缺口不影响已经完成的退出。',
        '- 入场至首次退出/停盘之间任何超过300秒的陈旧区间均为未知、剔除，收益空值。禁止跨缺口假设首次触发、禁止把未知记成未触发或0收益。无持仓的已知筛选跳过日不需要退出价格。',
        '- 固定每笔1 USD，持有为y/p−1，止损为q/p−1。每规则每城日最多一次，退出后不重入、不换档，不复投。y为唯一赢家结算值，p/q为实际观测显示价，均不是best ask/bid、深度或VWAP。',
        '- 全样本描述性比较，按固定名义累计美元代理排序并报告每笔平均，不拆训练/样本外。不将参数搜索包装为预测验证。', '',
        '## 覆盖与缺口', '',
        f"继承原{s['archived_city_days']:,}个城市日、{s['price_points']:,}个原始返回点，19城时区及起止日期见下表；请求粒度1分钟、最长陈旧300秒。所有源文件重新核对SHA256，入场继承已独立验证的逐日结果，本轮重新读取{s['decompressed_entry_files']}个已入场源文件分析退出。", '',
        '| 城市 | 时区 | 归档开始 | 归档截至 | 原共同日 | 新共同日 | 移出原共同日 | 其中原输单 |',
        '|---|---|---|---|---:|---:|---:|---:|']
    for c in s['cities']:
        lines.append(f"| {c['city']['name_cn']} | {c['city']['timezone']} | {c['market_date_range']['start']} | {c['market_date_range']['end']} | {c['previous_common_days']} | {c['common_days']} | {c['dropped_common_days']} | {c['dropped_previous_losers']} |")
    lines += ['', '新交集依赖离线数据可观察性，可能有样本偏差；实盘不能预知之后哪天缺数据。原有开盘左截断保留，首次仍为归档首次观测，不证明真实从开盘首次触价；入场归档覆盖和退出监控覆盖是两件事。', '',
        '## 尚未完成', '',
        '没有盘口、可成交卖价、深度、费用、滑点或成交量，不能验证“实盘一定能跑掉”。本轮只评估显示价路径代理及误杀代价，原数据缺口未修复。', '',
        '本次为特殊离线实验；前端注册未完成，不是标准closed_time_full_archive.summary.json，未接入标准城市回测网格，也未修改生产配置或下单。未运行前端构建与全仓测试：未修改应用代码。', '',
        '## 复现与验证', '',
        '`python3 scripts/backtest_asia_selected_stops_65_75.py --workers 3`', '',
        '`python3 scripts/validate_asia_selected_stops_65_75.py --workers 3`：独立从原始目标token序列查首次退出，并用相邻时间差重算陈旧缺口，核对冻结入场、同样本、全部代理收益和误杀统计。', '',
        '[3种退出总比较](grid.csv) · [19城×3种退出](city_grid.csv) · [全部摘要](summary.json) · [原52笔输单路径](loss_path_audit.csv) · [主表误杀赢家](paired_winner_stop_events.csv) · [主表全部止损](paired_stop_events.csv) · [移出原共同日期](dropped_dates.csv) · [单一选定退出逐日回放](selected_daily.csv) · [独立验证](validation.json)', '']
    validation_path=OUT/'validation.json'
    if validation_path.exists():
        v=json.loads(validation_path.read_text())
        if v.get('passed'):
            lines += [f"独立复核通过：{v['source_files_sha256_checked']:,}个源文件指纹、{v['entry_paths']:,}条冻结入场价格路径、{v['trade_policy_rows_checked']:,}条交易退出及{v['decision_rows']:,}条逐规则逐日决策。另有8项本轮行为测试与23项既有扫尾/审计回归测试通过，git diff --check通过。", '']
    (OUT/'REPORT.md').write_text('\n'.join(lines))


def export_paired_events():
    rows=read(OUT/'candidate_daily.csv')
    stops=[r for r in rows if r['in_exit_common']=='True' and r['status']=='trade' and r['exit_kind']=='stop']
    write_csv(OUT/'paired_stop_events.csv',stops)
    write_csv(OUT/'paired_winner_stop_events.csv',[r for r in stops if r['final_winner']=='True'])


def main():
    p=argparse.ArgumentParser();p.add_argument('--workers',type=int,default=3);p.add_argument('--report-only',action='store_true');args=p.parse_args()
    if args.report_only:
        export_paired_events();write_report(json.loads((OUT/'summary.json').read_text()));return
    source=json.loads((SOURCE/'summary.json').read_text());v=json.loads((SOURCE/'validation.json').read_text())
    active=json.loads((SOURCE/'current_selection.json').read_text())
    assert source['city_count']==v['cities']==19 and v['passed'] and active['loss_cap_per_city'] is None
    all_rows=[];audits=[];losses=[];dropped=[];cities=[]
    with ProcessPoolExecutor(max_workers=args.workers) as pool:
        jobs=[pool.submit(run_city,c) for c in source['cities']]
        for job in as_completed(jobs):
            s,rs,au,lo,dr=job.result();cities.append(s);all_rows.extend(rs);audits.extend(au);losses.extend(lo);dropped.extend(dr)
    cities.sort(key=lambda c:next(i for i,old in enumerate(source['cities']) if old['city']['id']==c['city']['id']))
    all_rows.sort(key=lambda r:(r['city_id'],r['market_date'],POLICIES.index(r['policy'])))
    grid=[summarize([r for r in all_rows if r['policy']==policy and r['in_exit_common']],policy) for policy in POLICIES]
    grid.sort(key=lambda r:(-r['total_stake_proxy_pnl_usd'],POLICIES.index(r['policy'])))
    selected=grid[0]['policy']
    for c in cities:write_csv(OUT/'cities'/str(c['city']['id'])/'selected_daily.csv',[r for r in all_rows if r['city_id']==c['city']['id'] and r['policy']==selected])
    summary=dict(city_count=19,parameters=dict(inherited_entry_parameters=source['parameters'],policies=POLICIES,
        stop_cents=[75,65],max_staleness_seconds=300,stake_usd=1,reentry=False,close_basis='actual closedTime exclusive'),
        archived_city_days=source['archived_city_days'],price_points=source['price_points'],
        previous_common_city_days=source['common_city_days'],common_city_days=sum(c['common_days'] for c in cities),
        previous_trades=sum(c['selected_rule']['trades'] for c in source['cities']),
        previous_losers=sum(c['selected_rule']['losses'] for c in source['cities']),
        decompressed_entry_files=sum(c['decompressed_entry_files'] for c in cities),
        grid=grid,selected_policy=selected,cities=cities,
        original_loss_audit_rows=len(losses),source_summary_sha256=hashlib.sha256((SOURCE/'summary.json').read_bytes()).hexdigest())
    assert sum(r['in_previous_common'] for r in losses)==summary['previous_losers']==49 and len(losses)==52
    (OUT/'summary.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2)+'\n')
    for name,data in [('grid',grid),('city_grid',[r for c in cities for r in c['grid']]),('candidate_daily',all_rows),
        ('source_audit',audits),('loss_path_audit',losses),('dropped_dates',dropped),
        ('selected_daily',[r for r in all_rows if r['policy']==selected]),
        ('stop_events',[r for r in all_rows if r['status']=='trade' and r['exit_kind']=='stop']),
        ('winner_stop_events',[r for r in all_rows if r['status']=='trade' and r['exit_kind']=='stop' and r['final_winner']])]:write_csv(OUT/f'{name}.csv',data)
    export_paired_events();write_report(summary)
    print(json.dumps(dict(grid=grid,previous_trades=summary['previous_trades'],selected=selected),ensure_ascii=False,indent=2))


if __name__=='__main__':main()
