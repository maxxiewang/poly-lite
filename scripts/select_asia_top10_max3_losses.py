#!/usr/bin/env python3
"""Reselect the requested ten cities with <=3 historical losses, fixed cohorts."""
import csv
import hashlib
import json
import math

from audit_weather_price_tail_exit import ROOT,write_csv

SOURCE=ROOT/'output/weather/asia_19_entry_1h_floor45_90_98'
OUT=SOURCE/'top10_max3_losses'
CITY_IDS=(49,3,8,51,5,9,6,7,39,1)
LOSS_CAP=3


def read(path):
    with path.open() as f:return list(csv.DictReader(f))


def near(a,b):
    assert math.isclose(float(a),float(b),rel_tol=0,abs_tol=1e-10),(a,b)


def main():
    parent=json.loads((SOURCE/'summary.json').read_text())
    verified=json.loads((SOURCE/'validation.json').read_text())
    assert verified['passed'] and verified['cities']==parent['city_count']==19
    assert verified['decision_rows']==parent['archived_city_days']*9
    assert tuple(c['city']['id'] for c in parent['cities'][:10])==CITY_IDS
    selected_cities=[];grid=[];loss_cases=[]
    OUT.mkdir(parents=True,exist_ok=True)
    for source in parent['cities'][:10]:
        city=source['city'];ident=city['id'];original=SOURCE/'cities'/str(ident)
        with (original/'validation.json').open() as f:validation=json.load(f)
        assert validation['passed'] and validation['source_files_sha256_checked']==source['archived_days']
        rows=read(original/'entry_decisions.csv');common=set(source['common_dates'])
        # Reconcile all nine candidates from the audited decisions, using the
        # same dates. Historical losing days are never removed from a rule.
        for rule in source['grid']:
            q=rule['threshold_cents']
            own=[r for r in rows if int(r['threshold_cents'])==q]
            assert len(own)==source['archived_days']
            paired=[r for r in own if r['market_date'] in common]
            assert len(paired)==len(common) and all(r['status']!='excluded' for r in paired)
            bought=[r for r in paired if r['status']=='buy_hold']
            assert len(bought)==rule['trades'] and sum(r['final_winner']=='False' for r in bought)==rule['losses']
            near(rule['total_stake_proxy_pnl_usd'],math.fsum(float(r['stake_proxy_pnl_usd']) for r in bought))
            if bought:near(rule['mean_trade_proxy_usd'],float(rule['total_stake_proxy_pnl_usd'])/len(bought))
            for r in own:
                if r['status']=='buy_hold':near(r['stake_proxy_pnl_usd'],int(r['final_winner']=='True')/float(r['entry_price'])-1)
                elif r['status']=='skip_filter':near(r['stake_proxy_pnl_usd'],0)
                else:assert r['status']=='excluded' and not r['stake_proxy_pnl_usd']
        eligible=sorted([r for r in source['grid'] if r['losses']<=LOSS_CAP],
                        key=lambda r:(-r['total_stake_proxy_pnl_usd'],-r['trades'],r['threshold_cents']))
        assert eligible,f'{city}: no rule meets historical loss cap'
        best=eligible[0]
        chosen=[r for r in rows if int(r['threshold_cents'])==best['threshold_cents']]
        own_buys=[r for r in chosen if r['status']=='buy_hold']
        own_losses=sum(r['final_winner']=='False' for r in own_buys)
        # Additional audit: the complete observable replay also meets the cap,
        # including dates outside the common grid cohort. Unknowns stay unknown.
        assert own_losses<=LOSS_CAP
        for rule in source['grid']:
            grid.append(dict(city_id=ident,city=city['name_cn'],**rule,
                             meets_loss_cap=rule['losses']<=LOSS_CAP,
                             selected=rule['threshold_cents']==best['threshold_cents']))
        out=OUT/'cities'/str(ident);out.mkdir(parents=True,exist_ok=True)
        write_csv(out/'selected_daily.csv',chosen)
        losses=[dict(city_id=ident,city=city['name_cn'],**r) for r in own_buys if r['final_winner']=='False']
        loss_cases.extend(losses)
        write_csv(out/'loss_cases.csv',losses)
        result=dict(city=city,market_date_range=source['market_date_range'],archived_days=source['archived_days'],
            common_days=source['common_days'],common_dates=source['common_dates'],parameters=source['parameters'],
            loss_cap_per_city=LOSS_CAP,loss_cap_scope='fixed common dates; full observable replay additionally audited',
            previous_rule=source['selected_rule'],selected_rule=best,eligible_rules=eligible,
            selected_own_observable_days=sum(r['status']!='excluded' for r in chosen),
            selected_own_trades=len(own_buys),selected_own_losses=own_losses,
            selected_own_total_proxy_usd=math.fsum(float(r['stake_proxy_pnl_usd']) for r in own_buys),
            changed=best['threshold_cents']!=source['selected_rule']['threshold_cents'],
            source_decisions_sha256=hashlib.sha256((original/'entry_decisions.csv').read_bytes()).hexdigest())
        (out/'summary.json').write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n')
        selected_cities.append(result)
    ranked=sorted(selected_cities,key=lambda c:(-c['selected_rule']['total_stake_proxy_pnl_usd'],c['city']['id']))
    ranking=[dict(city_id=c['city']['id'],city=c['city']['name_cn'],previous_threshold_cents=c['previous_rule']['threshold_cents'],
                  selected_own_losses=c['selected_own_losses'],**c['selected_rule']) for c in ranked]
    result=dict(city_count=len(ranked),scope_city_ids=list(CITY_IDS),loss_cap_per_city=LOSS_CAP,
        selection_basis='Within each original fixed city cohort: losses <=3, then cumulative fixed-$1 display-price proxy USD descending',
        archived_city_days=sum(c['archived_days'] for c in ranked),common_city_days=sum(c['common_days'] for c in ranked),
        excluded_asia_city_ids=[c['city']['id'] for c in parent['cities'][10:]],
        parameters=parent['parameters'],cities=ranked,
        source_sha256={name:hashlib.sha256((SOURCE/name).read_bytes()).hexdigest() for name in ('summary.json','validation.json')},
        validation=dict(passed=True,city_cohorts_unchanged=True,candidate_rules_reconciled=len(grid),
                        selected_daily_rows=sum(c['archived_days'] for c in ranked),
                        selected_common_and_full_observable_losses_within_cap=True,
                        original_raw_replay_validation='../validation.json'))
    write_csv(OUT/'city_ranking.csv',ranking);write_csv(OUT/'grid.csv',grid);write_csv(OUT/'loss_cases.csv',loss_cases)
    (OUT/'summary.json').write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n')
    (OUT/'validation.json').write_text(json.dumps(result['validation'],ensure_ascii=False,indent=2)+'\n')
    lines=['# 亚区原榜前10城：每城历史输单≤3笔后重新选门槛', '',
        '固定保留原榜青岛至惠灵顿的10城：青岛、东京、深圳、卡拉奇、成都、台北、重庆、上海、釜山、惠灵顿。其余亚区9城退出本轮选择，原19城研究资料仍保留用于复核。本文件是研究配置，未修改生产交易或城市配置。', '',
        '约束为每城历史最终输单≤3笔，包含3笔；在90–98¢候选中，满足约束后按固定1 USD累计显示价代理美元降序选择单一门槛。同值依次按交易笔数降序、门槛升序。沿用每城原共同日期，不删输单、不改变入场前1小时≥45¢条件，不叠加门槛。', '',
        '## 调整后的列表', '',
        '| 城市 | 原门槛¢ | 新门槛¢ | 入场笔数 | 输单 | 累计代理USD | 每笔平均USD |',
        '|---|---:|---:|---:|---:|---:|---:|']
    for c in ranked:
        r=c['selected_rule'];old=c['previous_rule']
        lines.append(f"| {c['city']['name_cn']} | {old['threshold_cents']} | {r['threshold_cents']} | {r['trades']} | {r['losses']} | {r['total_stake_proxy_pnl_usd']:+.4f} | {r['mean_trade_proxy_usd']:+.4f} |")
    lines += ['', '## 变化及代价', '',
        '- 卡拉奇：90→96¢，共同样本由88笔/4输单变为109笔/3输单，累计代理+3.3582→+0.6630 USD。',
        '- 台北：92→98¢，由89笔/4输单变为129笔/3输单，累计代理+2.4593→−1.1042 USD。仅98¢满足≤3笔，且结果为负。不能把满足输单上限等同于正收益。',
        '- 其余8城门槛保持不变。列表按约束后的累计代理美元重排，因此惠灵顿不再是排序末位；城市成员仍固定为原前10城，没有补入其他城市。', '',
        '历史输单数约束是全样本事后选参指标，入场时无法知道未来输单，不能保证以后每城最多输3笔。各城交易次数不同，输单笔数也不等于相同的失败率；约束后仍须同时看累计与每笔代理收益。', '',
        '## 数据覆盖、规范要求与当前实现', '',
        f"本轮10城保留{result['archived_city_days']:,}个归档城市日、{result['common_city_days']:,}个共同城市日，各城9个门槛使用各自同一组日期。原19城原始文件及33,264条决策已独立复核，本次只重新选择已验证候选，并从逐日决策重算本轮90组的笔数、输单和代理收益。", '',
        '| 城市 | IANA时区 | 归档开始 | 归档截至 | 归档日 | 共同日 | 共同样本外日 | 全部可观察回放输单 |',
        '|---|---|---|---|---:|---:|---:|---:|']
    for c in ranked:
        lines.append(f"| {c['city']['name_cn']} | {c['city']['timezone']} | {c['market_date_range']['start']} | {c['market_date_range']['end']} | {c['archived_days']} | {c['common_days']} | {c['archived_days']-c['common_days']} | {c['selected_own_losses']} |")
    lines += ['',
        '已额外核对选定配置全部自身可观察日期，含共同样本之外的日期，已知输单也均≤3笔；数据未知的日期仍为空值，不当作零收益或保证没有输单。排名仍只按原固定共同日期的累计美元代理收益，未改用不同样本重新挑选。', '',
        '每城使用自身IANA时区，从事件开盘包含目标日前价格至实际closedTime之前；实际首次观测到≥入场门槛且<100¢时，判断同一YES token此前[入场−60分钟,入场)每60秒采样是否一直≥45¢。所有档位必须完整且最长陈旧300秒；唯一赢家有效。首次条件失败即跳过整日，不向后重挑；数据缺口则剔除。接受后持有至结算，不止损、不重入、不复投。', '',
        '规范要求全样本描述性比较，固定1 USD收益y/p−1，按累计美元代理排序并报告每笔平均；本次遵循这些要求，没有训练/样本外拆分。p使用实际首次观测价，可能跳过门槛，不是历史best ask、深度或VWAP；未计费用、滑点，不称可成交收益。', '',
        '每城selected_daily.csv仅保留本次重新选定的一个门槛，含全部归档日、实际入场/结算、共同样本标记及未知/跳过状态。没有把原选定门槛与新门槛的收益相加。', '',
        '## 尚未完成与边界', '',
        '原开盘左截断、陈旧/缺失面板等缺口仍存在，详见[原19城报告](../REPORT.md)及各城原excluded_dates.csv。没有新增归档或修复未知日，不能证明真实首次触价、实际可成交或未来输单上限。', '',
        '本次离线约束调整完成；前端注册未完成，用户指定的90–98¢实验不是标准closed_time_full_archive.summary.json，未接入标准城市回测网格。未改应用/生产配置，未运行前端构建和全仓测试。', '',
        '## 复现与验证', '',
        '`python3 scripts/select_asia_top10_max3_losses.py`：从已独立验证的逐日决策重算90组，核对固定日期、固定1 USD公式、输单约束、单一配置回放与输入SHA256。格式检查使用git diff --check及新增文件检查。', '',
        '[调整后摘要与研究配置](summary.json) · [调整后列表](city_ranking.csv) · [90组候选及是否合格](grid.csv) · [选定配置输单日期](loss_cases.csv) · [验证记录](validation.json)', '']
    (OUT/'REPORT.md').write_text('\n'.join(lines))
    print(json.dumps(dict(validation=result['validation'],changes=[dict(city=c['city']['name_cn'],old=c['previous_rule']['threshold_cents'],new=c['selected_rule']['threshold_cents']) for c in ranked if c['changed']]),ensure_ascii=False))


if __name__=='__main__':main()
