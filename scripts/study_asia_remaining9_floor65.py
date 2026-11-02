#!/usr/bin/env python3
"""Describe the remaining nine Asian cities under a fixed past-hour 65c floor."""
import csv
import gzip
import hashlib
import json
import math
import re

from audit_weather_price_tail_exit import ROOT,write_csv
from design_asia_zero_loss_entries import accepted,evaluate,read

BASE=ROOT/'output/weather/asia_19_entry_1h_floor45_90_98'
DESIGN=ROOT/'output/weather/asia_19_zero_loss_entry_design'
OUT=ROOT/'output/weather/asia_remaining9_1h_floor65_90_98'


def stats(rows,common,q):
    r=evaluate(rows,common,q,65)
    own=[x for x in rows if int(x['threshold_cents'])==q and accepted(x,65)]
    paired=[x for x in own if x['market_date'] in common]
    wins=[x for x in paired if x['final_winner']=='True']
    r.update(own_total_proxy_usd=math.fsum(int(x['final_winner']=='True')/float(x['entry_price'])-1 for x in own),
             own_mean_trade_proxy_usd=(math.fsum(int(x['final_winner']=='True')/float(x['entry_price'])-1 for x in own)/len(own)) if own else None,
             mean_entry_price_cents=100*math.fsum(float(x['entry_price']) for x in paired)/len(paired) if paired else None,
             exact_threshold_observations=sum(abs(float(x['entry_price'])*100-q)<1e-9 for x in paired),
             failure_rate=r['losses']/r['trades'] if r['trades'] else None,
             winner_flip_stress_low_usd=r['total_stake_proxy_pnl_usd']-max(1/float(x['entry_price']) for x in wins) if wins else None,
             winner_flip_stress_high_usd=r['total_stake_proxy_pnl_usd']-min(1/float(x['entry_price']) for x in wins) if wins else None)
    return r


def decision(original,city,q):
    r=dict(original,city_id=city['id'],city=city['name_cn'],history_floor_cents=65,source_status=original['status'],
           rule_id=f'{q}_floor65_60m_hold',in_common_cohort=original['in_common_cohort']=='True')
    passed=accepted(original,65)
    if passed is None:
        assert original['status']=='excluded';r['stake_proxy_pnl_usd']=None
    elif passed:
        r.update(status='buy_hold',stake_proxy_pnl_usd=int(original['final_winner']=='True')/float(original['entry_price'])-1)
    else:r.update(status='skip_filter',reason='history_price_below_65c',stake_proxy_pnl_usd=0.0,
                  exit_kind=None,exit_local=None,exit_price=None)
    return r


def main():
    design=json.loads((DESIGN/'summary.json').read_text());parent=json.loads((BASE/'summary.json').read_text())
    uniform=json.loads((DESIGN/'uniform65_except_qingdao/summary.json').read_text())
    done={c['city']['id'] for c in uniform['cities']}
    inputs=[c for c in design['cities'] if c['city']['id'] not in done];assert len(inputs)==9
    verification=json.loads((BASE/'validation.json').read_text());assert verification['passed'] and verification['cities']==19
    OUT.mkdir(parents=True,exist_ok=True)
    cities=[];all_grid=[];all_daily=[];selected_daily=[];all_losses=[];closest=[];selected=[]
    for source in inputs:
        city=source['city'];ident=city['id'];path=BASE/'cities'/str(ident)/'entry_decisions.csv'
        assert hashlib.sha256(path.read_bytes()).hexdigest()==source['source_decisions_sha256']
        rows=read(path);common=set(source['common_dates']);grid=[]
        for q in range(90,99):
            r=stats(rows,common,q)
            original=next(x for x in source['grid'] if x['threshold_cents']==q and x['history_floor_cents']==65)
            for k,value in original.items():assert r[k]==value,(ident,q,k)
            grid.append(r);all_grid.append(dict(city_id=ident,city=city['name_cn'],**r))
            all_daily.extend(decision(row,city,q) for row in rows if int(row['threshold_cents'])==q)
        grid.sort(key=lambda r:(-r['total_stake_proxy_pnl_usd'],-r['trades'],r['threshold_cents']))
        best=grid[0];assert best['trades']>0
        zero=[r for r in grid if r['historical_zero_loss_candidate']]
        lowloss=min(r['own_losses'] for r in grid if r['own_trades']>0)
        near=next(r for r in grid if r['own_trades']>0 and r['own_losses']==lowloss)
        closest.append(dict(city_id=ident,city=city['name_cn'],**near))
        q=best['threshold_cents'];daily=[decision(row,city,q) for row in rows if int(row['threshold_cents'])==q]
        buys=[r for r in daily if r['status']=='buy_hold'];paired=[r for r in buys if r['in_common_cohort']]
        assert len(daily)==source['archived_days'] and len(paired)==best['trades'] and len(buys)==best['own_trades']
        assert sum(r['final_winner']=='False' for r in paired)==best['losses']
        assert sum(r['final_winner']=='False' for r in buys)==best['own_losses']
        assert math.isclose(math.fsum(r['stake_proxy_pnl_usd'] for r in paired),best['total_stake_proxy_pnl_usd'],abs_tol=1e-10)
        original_study=next(c for c in parent['cities'] if c['city']['id']==ident)
        floor45=next(r for r in original_study['grid'] if r['threshold_cents']==q)
        raw_inventory=json.loads((ROOT/original_study['source_inventory']).read_text())
        raw_dates={a['market_date']:a for a in raw_inventory['audit']}
        loss_rows=[]
        for r in buys:
            if r['final_winner']!='False':continue
            a=raw_dates[r['market_date']];raw=(ROOT/a['source']).read_bytes();assert hashlib.sha256(raw).hexdigest()==a['sha256']
            payload=json.loads(gzip.decompress(raw));meta=payload['metadata']
            winners=[m for m in meta if m['is_winner']=='true'];assert len(winners)==1
            token=next(m for m in meta if m['yes_token']==r['token']);assert token['is_winner']=='false'
            assert token['bucket_title']==r['bucket']
            match=re.fullmatch(r'(-?\d+(?:\.\d+)?)°C(?: or (higher|below))?',r['bucket']);assert match
            suffix=match[1]+'c'+('or'+match[2] if match[2] else '')
            loss_rows.append(dict(city_id=ident,city=city['name_cn'],market_date=r['market_date'],threshold_cents=q,
                history_floor_cents=65,bought_bucket=r['bucket'],winner_bucket=winners[0]['bucket_title'],
                entry_local=r['entry_local'],entry_price=r['entry_price'],in_common_cohort=r['in_common_cohort'],
                pre_entry_min_cents=r['history_min_price_cents'],stake_proxy_pnl_usd=-1.0,
                url='https://www.betmoar.fun/market/'+payload['event']['slug']+'-'+suffix))
        all_losses.extend(loss_rows);selected_daily.extend(daily)
        result=dict(city=city,market_date_range=source['market_date_range'],archived_days=source['archived_days'],
            common_days=source['common_days'],common_dates=source['common_dates'],source_decisions_sha256=source['source_decisions_sha256'],
            grid=grid,selected_rule=best,zero_loss_candidate_count=len(zero),
            positive_threshold_count=sum(r['total_stake_proxy_pnl_usd']>0 for r in grid),
            positive_own_replay_threshold_count=sum(r['own_total_proxy_usd']>0 for r in grid),
            minimum_own_losses=near['own_losses'],minimum_own_loss_reference=near,
            same_threshold_floor45=floor45,mean_price_proxy_only=True)
        out=OUT/'cities'/str(ident);out.mkdir(parents=True,exist_ok=True)
        write_csv(out/'grid.csv',grid);write_csv(out/'selected_daily.csv',daily);write_csv(out/'loss_cases.csv',loss_rows)
        (out/'summary.json').write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n')
        selected.append(dict(city_id=ident,city=city['name_cn'],positive_threshold_count=result['positive_threshold_count'],
            positive_own_replay_threshold_count=result['positive_own_replay_threshold_count'],**best))
        cities.append(result)
    selected.sort(key=lambda r:(-r['total_stake_proxy_pnl_usd'],r['city_id']))
    cities.sort(key=lambda c:next(i for i,r in enumerate(selected) if r['city_id']==c['city']['id']))
    summary=dict(status='descriptive_research_for_future_production_consideration_not_production_enabled',city_count=9,
        parameters=dict(lookback_minutes=60,history_floor_cents=65,entry_threshold_cents=list(range(90,99)),
            loss_cap=None,zero_loss_preference='report if present; do not force zero',
            selection_basis='cumulative fixed-$1 historical display-price proxy USD on each city fixed cohort',
            stake_usd=1,sample_seconds=60,max_staleness_seconds=300,exit='hold_to_settlement',reentry=False),
        excluded_already_studied_city_ids=sorted(done),cities=cities,selected_candidates=selected,
        zero_loss_cities=sum(c['zero_loss_candidate_count']>0 for c in cities),
        archived_city_days=sum(c['archived_days'] for c in cities),common_city_days=sum(c['common_days'] for c in cities),
        common_trades=sum(r['trades'] for r in selected),common_losses=sum(r['losses'] for r in selected),
        own_trades=sum(r['own_trades'] for r in selected),own_losses=sum(r['own_losses'] for r in selected),
        candidate_rules=len(all_grid),source_design_sha256=hashlib.sha256((DESIGN/'summary.json').read_bytes()).hexdigest(),
        source_parent_sha256=hashlib.sha256((BASE/'summary.json').read_bytes()).hexdigest(),
        validation=dict(passed=True,derived_candidates_reconciled=81,date_cohorts_unchanged=True,
                        selected_daily_rows=len(selected_daily),loss_source_files_checked=len(all_losses),
                        no_new_exclusion_to_achieve_zero=True,production_configuration_changed=False))
    for name,data in [('grid',all_grid),('selected_candidates',selected),('minimum_loss_references',closest),
                      ('candidate_daily',all_daily),('selected_daily',selected_daily),('loss_cases',all_losses)]:write_csv(OUT/f'{name}.csv',data)
    (OUT/'summary.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2)+'\n')
    (OUT/'validation.json').write_text(json.dumps(summary['validation'],ensure_ascii=False,indent=2)+'\n')
    fmt=lambda v:'—' if v is None else f'{v:+.4f}'
    lines=['# 亚洲区剩余9城：前1小时一直≥65¢的城市特点', '',
        '范围为零输单10城草案之外的深圳、台北、惠灵顿、勒克瑙、马尼拉、北京、首尔、香港、吉隆坡。统一前60分钟全部采样≥65¢，独立比较90–98¢入场，接受后持有结算。未强制历史零输单，也未把任何城市接入生产。', '',
        f"本轮{summary['candidate_rules']}组中，没有城市找到非零交易且共同样本和全部自身可观察回放均零输单的配置。下表按各城固定共同日期的累计1 USD显示价代理收益选门槛，9城中{sum(r['total_stake_proxy_pnl_usd']>0 for r in selected)}城最优值为正。结果属于全样本描述性选参，不能证明未来表现。", '',
        '## 单一累计最优门槛', '',
        '“共同”是各城9个门槛共同可判断的原固定日期；“全部可观察”额外包含该单一配置自身能判断的其他日期，收益不拿来跨不同样本选参。表内顺序不代表城市未来优劣。', '',
        '| 城市 | 入场¢ | 共同笔数 | 共同输单 | 全部可观察笔数/输单 | 累计代理USD | 每笔平均USD | 全部可观察累计USD | 正收益门槛数/9 |',
        '|---|---:|---:|---:|---|---:|---:|---:|---:|']
    for r in selected:
        lines.append(f"| {r['city']} | {r['threshold_cents']} | {r['trades']} | {r['losses']} | {r['own_trades']}/{r['own_losses']} | {fmt(r['total_stake_proxy_pnl_usd'])} | {fmt(r['mean_trade_proxy_usd'])} | {fmt(r['own_total_proxy_usd'])} | {r['positive_threshold_count']}/9 |")
    lines += ['', '## 城市特点：研究优先级的依据', '',
        '- **勒克瑙、马尼拉**：共同样本中9个门槛均为正值，累计最高分别在96¢。不只靠一个孤立门槛出现正值；勒克瑙需注意共同样本外另有1笔输单。',
        '- **深圳、惠灵顿**：累计最高都在95¢；深圳95/96¢均为1笔共同输单，惠灵顿95–97¢均为1笔。升到98¢没有带来更好结果，不能认为越接近100¢越稳。',
        '- **香港**：93–96¢为正，96¢最高；97/98¢又转负，对门槛较敏感。65¢底线在同一个96¢门槛下减少了输单，值得继续研究其筛选机制。',
        '- **吉隆坡**：97¢历史最大值为正，但只比固定1 USD的一笔完整损失多赚不到1 USD，对再多一笔输单敏感。其余门槛多为负，不能只看最优格。',
        '- **北京**：90¢最高，仅18笔、1输单；只有2/9个门槛为正，样本和累计余量都有限。',
        '- **首尔**：共同样本最佳94¢为48笔/2输单、+0.5683 USD；纳入该配置其他已知日期后为52笔/3输单、−0.2812 USD。全部自身可观察回放的9个门槛均为负，需要重点审视共同样本筛选带来的差异。',
        '- **台北**：共同样本和各配置全部可观察回放的9个门槛均为负；98¢虽然只剩2笔输单，仍比累计最优93¢更亏。当前框架缺少支持其纳入的历史代理证据。', '',
        '这些只描述价格规则在现有日期上的结果，不解释为气象原因，也不能把城市名称本身当成未来信号。', '',
        '## 全部9门槛：同一城市用同一日期', '',
        '每格：累计代理USD（入场数/输单数）。', '',
        '| 城市 | '+' | '.join(f'{q}¢' for q in range(90,99))+' |','|---|'+'---:|'*9]
    for c in cities:
        g={r['threshold_cents']:r for r in c['grid']}
        lines.append('| '+c['city']['name_cn']+' | '+' | '.join(f"{fmt(g[q]['total_stake_proxy_pnl_usd'])}（{g[q]['trades']}/{g[q]['losses']}）" for q in range(90,99))+' |')
    lines += ['', '## 最少已知输单的参考参数：不替换主表', '',
        '先找全部自身可观察回放输单数最少的门槛，同值按共同样本累计代理USD排序。这只展示“少输几笔”的代价，主选择及逐日回放仍为累计最大值配置。', '',
        '| 城市 | 参考门槛¢ | 共同笔数 | 共同输单 | 全部可观察输单 | 共同累计代理USD |',
        '|---|---:|---:|---:|---:|---:|']
    for r in closest:lines.append(f"| {r['city']} | {r['threshold_cents']} | {r['trades']} | {r['losses']} | {r['own_losses']} | {fmt(r['total_stake_proxy_pnl_usd'])} |")
    lines += ['', '## 65¢底线的代价：在相同入场门槛下与45¢比较', '',
        '| 城市 | 入场¢ | 45¢笔数/输单 | 45¢累计USD | 65¢笔数/输单 | 65¢累计USD |',
        '|---|---:|---|---:|---|---:|']
    for c in cities:
        a=c['same_threshold_floor45'];b=c['selected_rule']
        lines.append(f"| {c['city']['name_cn']} | {b['threshold_cents']} | {a['trades']}/{a['losses']} | {fmt(a['total_stake_proxy_pnl_usd'])} | {b['trades']}/{b['losses']} | {fmt(b['total_stake_proxy_pnl_usd'])} |")
    lines += ['', '例如深圳95¢、惠灵顿95¢提高底线后，输单数未减少，主要减少赢家机会；台北93¢提高底线虽减少1笔输单，却放弃更多赢家，累计转负。提高底线的效果因城市和门槛而异。', '',
        '## 一笔赢家改为输单的敏感度', '',
        '保持交易集合不变，把任意一笔历史赢家改为输单，其代理收益会减少1/p USD。下表给出所有可被改判赢家造成的累计结果区间；这是确定性的历史压力计算，不是未来概率估计，也不是交易成本模型。', '',
        '| 城市 | 原累计USD | 一笔赢家改输后的累计USD区间 | 实际首次显示价平均¢ | 恰好门槛价观测/入场数 |',
        '|---|---:|---|---:|---|']
    for r in selected:
        lines.append(f"| {r['city']} | {fmt(r['total_stake_proxy_pnl_usd'])} | {fmt(r['winner_flip_stress_low_usd'])}至{fmt(r['winner_flip_stress_high_usd'])} | {r['mean_entry_price_cents']:.4f} | {r['exact_threshold_observations']}/{r['trades']} |")
    lines += ['', '## 选定配置的全部已知输单', '',
        '以下包括共同样本外已知输单；“否”表示不计入主表，但不能当作没有发生。买入档与赢家档均从原始唯一赢家元数据核对。', '',
        '| 城市 | 市场日期 | 买入档 | 最终赢家档 | 属于共同样本 |',
        '|---|---|---|---|---|']
    for r in all_losses:lines.append(f"| {r['city']} | {r['market_date']} | {r['bought_bucket']} | {r['winner_bucket']} | {'是' if r['in_common_cohort'] else '否'} |")
    lines += ['', '## 规范要求、覆盖与尚未完成', '',
        f"9城共{summary['archived_city_days']:,}个归档城市日、{summary['common_city_days']:,}个原固定共同城市日，主选配置共同样本合计{summary['common_trades']}笔/{summary['common_losses']}输单，各配置全部可观察回放合计{summary['own_trades']}笔/{summary['own_losses']}输单。各城日期和时区如下；不同城市日期长度不同，不把排名外推为未来优劣。", '',
        '| 城市 | IANA时区 | 归档开始 | 归档截至 | 归档日 | 共同日 | 未纳入共同日 |',
        '|---|---|---|---|---:|---:|---:|']
    for c in cities:lines.append(f"| {c['city']['name_cn']} | {c['city']['timezone']} | {c['market_date_range']['start']} | {c['market_date_range']['end']} | {c['archived_days']} | {c['common_days']} | {c['archived_days']-c['common_days']} |")
    lines += ['',
        '价格请求粒度1分钟，每60秒采样前[入场−60分钟,入场)，全档完整新鲜、最长陈旧300秒。首次达到门槛时条件不符就跳过整日，不重挑、不重入。扫描从市场开盘开始包含目标日前价格，使用各城IANA时区和实际closedTime截止，不用endDate或机器时区。唯一赢家有效，接受后持有结算。', '',
        '沿用已独立验证的历史最低价特征与原日期交集，没有新增删除输单日期。数据缺失/陈旧是未知、收益空值，不能替代未交易或零输单。每笔固定1 USD代理y/p−1，按全样本累计USD选单一门槛并报告每笔平均；不拆训练/样本外，不将搜索包装为预测验证。', '',
        '每城selected_daily.csv只有主表选出的一个门槛，含所有归档日。其他门槛仅供比较，不与主配置叠加。实际p可能跳过门槛，历史p不是best ask、深度或VWAP，未计费用和滑点；尚不能据此直接执行或认定实盘盈利。', '',
        '未来生产纳入尚未完成：还缺历史可成交盘口、深度、费用/滑点及实时采集覆盖验证。部分城归档仅截至09-14，原开盘左截断和中途缺口未修复。本次没有启动生产、下单或修改原10城草案。', '',
        '前端注册未完成：本实验不是标准closed_time_full_archive.summary.json，未接入标准城市回测网格。未改应用代码，未运行前端构建/全仓测试；本次复用已验证特征，不重复下载和原始价格全量回放。', '',
        '## 复现与验证', '',
        '`python3 scripts/study_asia_remaining9_floor65.py`：原81格逐项核对、输入SHA256、逐日单一配置代理收益重算及14笔输单原始元数据核对；格式检查git diff --check及新增文件检查。', '',
        '[九城主配置](selected_candidates.csv) · [81组完整网格](grid.csv) · [最低输单参考](minimum_loss_references.csv) · [主配置逐日回放](selected_daily.csv) · [全部已知输单及链接](loss_cases.csv) · [摘要与城市状态](summary.json) · [验证](validation.json)', '']
    (OUT/'REPORT.md').write_text('\n'.join(lines))
    print(json.dumps(dict(cities=9,zero_loss_cities=summary['zero_loss_cities'],rules=len(all_grid),
        archived_days=summary['archived_city_days'],common_days=summary['common_city_days'],
        common_trades=summary['common_trades'],common_losses=summary['common_losses'],own_trades=summary['own_trades'],own_losses=summary['own_losses']),ensure_ascii=False))


if __name__=='__main__':main()
