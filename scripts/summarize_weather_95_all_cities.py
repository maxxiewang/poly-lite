#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Consolidate the 19 fixed-10:00 first-signal studies without changing rules."""
from collections import Counter
from datetime import datetime
import json
from pathlib import Path
from zoneinfo import ZoneInfo

from audit_polymarket_weather_95 import cities, upper_wilson, write_json
from build_weather_95_hourly_report import group_first_signals

ROOT = Path(__file__).resolve().parents[1]/'output/weather/consensus_95_10_19'
REGIONS = [('asia', '亚洲', ROOT), ('europe', '欧洲', ROOT/'europe'), ('america', '美洲', ROOT/'america')]


def load_all():
    result=[]
    for region,label,base in REGIONS:
        source=base/'hourly_first_signal.json'
        for c in json.loads(source.read_text())['cities']:
            city=c['city'];rows=c['daily'];n_days=len(rows)
            assert n_days==len({r['market_date'] for r in rows})
            summary_path=base/city['name'].lower().replace(' ','_')/'summary.json'
            s=json.loads(summary_path.read_text());assert not s['partial'] and not s['download_errors']
            assert s['requested_market_date_range']=={'start':'2025-01-01','end':'2026-10-20'}
            statuses=dict(Counter(r['status'] for r in rows));assert statuses==c['statuses']
            assert n_days==s['archived_market_days']==s['discovered_market_days']
            signals=[r for r in rows if r['status']=='signal'];n=len(signals)
            losses=sum(r['won']=='false' for r in signals);total=0.0
            for r in signals:
                assert r['won'] in ('true','false') and 95<=float(r['selected_price_cents'])<=100
                exact=(1 if r['won']=='true' else 0)/(float(r['selected_price_cents'])/100)-1
                assert abs(exact-float(r['stake_proxy_pnl_usd']))<=0.00001
                total+=float(r['stake_proxy_pnl_usd'])
            baseline=next(g for g in s['grid'] if g['checkpoint_local']=='10:00')
            assert n==baseline['signals'] and losses==baseline['losses']
            assert abs(total-baseline['total_stake_proxy_pnl_usd'])<0.00001
            groups=group_first_signals(rows,ZoneInfo(city['timezone']))
            assert sum(g['signals'] for g in groups)==n and sum(g['losses'] for g in groups)==losses
            for new,old in zip(groups,c['groups']):assert (new['hour'],new['signals'],new['losses'])==(old['hour'],old['signals'],old['losses'])
            no=statuses.get('no_signal_before_end',0);valid=n+no
            result.append(dict(city=city,region=region,region_cn=label,signals=n,losses=losses,failure_rate=losses/n,failure_rate_upper_95=upper_wilson(losses,n),total_stake_proxy_pnl_usd=round(total,6),mean_stake_proxy_pnl_usd=total/n,mean_display_price_cents=sum(float(r['selected_price_cents']) for r in signals)/n,archived_days=n_days,valid_days=valid,coverage=valid/n_days,no_signal_days=no,excluded_days=n_days-valid,statuses=statuses,market_date_range=s['market_date_range'],signal_date_range={'start':min(r['market_date'] for r in signals),'end':max(r['market_date'] for r in signals)},archive_exclusions=s['archive_exclusions'],groups=groups,source_summary=str(summary_path.relative_to(ROOT)),source_hourly=str(source.relative_to(ROOT)),failures=[r for r in signals if r['won']=='false']))
    assert len(result)==19 and {r['city']['id'] for r in result}=={c['id'] for c in cities('all')}
    return result


def main():
    all_cities=load_all()
    ranked=sorted(all_cities,key=lambda r:(-r['total_stake_proxy_pnl_usd'],-r['mean_stake_proxy_pnl_usd'],-r['signals'],r['city']['id']))
    risk=sorted(all_cities,key=lambda r:(r['failure_rate_upper_95'],r['failure_rate'],r['city']['id']))
    for i,r in enumerate(ranked,1):r['pnl_rank']=i
    for i,r in enumerate(risk,1):r['risk_upper_rank']=i
    n=sum(r['signals'] for r in ranked);k=sum(r['losses'] for r in ranked);total=sum(r['total_stake_proxy_pnl_usd'] for r in ranked)
    totals=dict(archived_city_days=sum(r['archived_days'] for r in ranked),valid_city_days=sum(r['valid_days'] for r in ranked),signals=n,losses=k,failure_rate=k/n,total_stake_proxy_pnl_usd=total,mean_stake_proxy_pnl_usd=total/n)
    pooled=[]
    for i in range(9):
        gs=[r['groups'][i] for r in ranked];nn=sum(g['signals'] for g in gs);kk=sum(g['losses'] for g in gs);pp=sum(g['total_stake_proxy_pnl_usd'] or 0 for g in gs)
        pooled.append(dict(hour=i+10,signals=nn,losses=kk,failure_rate=kk/nn if nn else None,total_stake_proxy_pnl_usd=round(pp,6)))
    assert sum(g['signals'] for g in pooled)==n and sum(g['losses'] for g in pooled)==k
    assert abs(sum(g['total_stake_proxy_pnl_usd'] for g in pooled)-total)<0.00001
    write_json(ROOT/'ALL_19_CITIES.summary.json',dict(rule='Fixed single local 10:00 start, first >=95c signal per city-day; monitor strictly before min(local 19:00, actual closedTime).',requested_market_date_range={'start':'2025-01-01','end':'2026-10-20'},fidelity_minutes=1,max_staleness_minutes=5,ranking_basis='Full-sample cumulative fixed-1-USD displayed-price proxy PnL; risk upper bound ranking is separate.',totals=totals,cities=ranked,pooled_hourly=pooled))
    L=['# 19城95¢热门档研究：统一汇总、排名与分析','',
       '本报告汇总本轮评分≥3的全部19城（亚洲7、欧洲3、美洲9），不是天气面板中所有城市。生成日期：2026-10-22；请求市场日期范围统一为2025-01-01至2026-10-20，未随报告日期追加数据。','',
       '## 结论先看','',
       '- **历史收益领先组：亚特兰大、青岛、巴拿马城、多伦多、洛杉矶。** 这是按全样本累计美元显示价代理收益排序，不是未来交易推荐。青岛的单笔平均收益在19城中最高，且有效日覆盖较高；亚特兰大的累计排名部分受触发次数更多影响。','',
       '- **风险较低的一组：青岛、亚特兰大、巴拿马城。** 它们的失败率单侧95% Wilson上界约4.2%，彼此非常接近，不能把小数点上的名次当成稳定优势。多伦多、洛杉矶、伊斯坦布尔、休斯顿也值得继续复核，尚不能认定未来翻车率低于其他城市。','',
       '- **当前统一规则下表现偏弱：东京、圣保罗累计代理收益为负。** 芝加哥、马德里、马尼拉、布宜诺斯艾利斯虽为正，但累计净额不足1美元，一笔额外的1美元全损信号就足以抹去现有累计代理盈利。','',
       '- **覆盖缺口影响结论。** 例如多伦多有效日覆盖约51%，亚特兰大约56%；不能把未纳入统计的日期视为没翻车。本报告给出历史研究优先级，不证明某城具有稳定可交易优势。','',
       '## 一、统一口径与总体结果','',
       '所有城市使用同一条规则：按本城IANA时区，在当地10:00读取完整、新鲜面板；热门档≥95¢立即记录，否则等待之后首次达到阈值。每城每天最多一次，后续监控严格早于当地19:00和实际closedTime中的较早者。10:00之前到过95¢不禁止之后的首次合格信号；10:00当下已经达到阈值的信号计入10–11点。','',
       '下载请求粒度为1分钟，每次返回价格更新都会参与回放；允许报价最大陈旧5分钟。10:00面板不合格或触发前出现监控断档的日期显式剔除。按实际首次触发时间分小时，不相加不同起始checkpoint，不拆训练集或样本外集，也不把各城网格最优参数混入本排名。','',
       '每笔固定名义投入1 USD，代理收益=y/p−1。全部金额都是历史显示价代理结果，未证明可以按该价格成交，未包含真实成交费用、滑点、深度约束或资金占用。','',
       f"- 归档：**{totals['archived_city_days']:,}个城市市场日**；有效日：**{totals['valid_city_days']:,}**；剔除：**{totals['archived_city_days']-totals['valid_city_days']:,}**。有效日包含触发和完整监控但未触发两类。",
       f'- 有效触发：**{n:,}次**；翻车：**{k}次**；按触发次数加权的翻车率：**{100*k/n:.2f}%**。',
       f'- 累计显示价代理收益：**${total:.4f}**；每次1美元名义投入的平均代理收益：**${total/n:.4f}**。',
       '- 总体数是各城市研究记录的描述性求和，未模拟跨城市共同预算、同时持仓、资金周转或风险相关性，不能当作可执行组合回测。','',
       '## 二、主排名：全样本累计美元显示价代理收益','',
       '按累计代理收益降序，平手按每笔平均、触发次数、城市ID排序。城市可得历史长度不同，所以必须同时看每笔平均和有效日覆盖。每笔平均列单位仍为美元，每笔投入固定1美元。','',
       '| 名次 | 城市 | 累计代理收益$ | 每笔平均$ | 翻车/触发 | 翻车率 | 平均入场价¢ | 有效日覆盖 |',
       '|---:|---|---:|---:|---:|---:|---:|---:|']
    for r in ranked:
        L.append(f"| {r['pnl_rank']} | {r['city']['name_cn']} | {r['total_stake_proxy_pnl_usd']:.4f} | {r['mean_stake_proxy_pnl_usd']:.4f} | {r['losses']}/{r['signals']} | {r['failure_rate']*100:.2f}% | {r['mean_display_price_cents']:.3f} | {r['coverage']*100:.1f}% |")
    L += ['', '## 三、单独看翻车风险，不与收益揉成任意总分','',
          '下面按失败率单侧95% Wilson上界升序排列，同时显示实际观察比例。上界考虑了二项模型下样本量差异，但不处理跨日相关性、缺失样本选择偏差或城市筛选偏差；不是未来翻车率承诺。它也不代表已经证明名次之间存在统计显著差异。','',
          '| 风险排序 | 城市 | 翻车/触发 | 观察翻车率 | 单侧95%上界 |', '|---:|---|---:|---:|---:|']
    for r in risk:L.append(f"| {r['risk_upper_rank']} | {r['city']['name_cn']} | {r['losses']}/{r['signals']} | {100*r['failure_rate']:.2f}% | {100*r['failure_rate_upper_95']:.2f}% |")
    L += ['', '## 四、如何解读城市差异','',
          '**青岛与亚特兰大应一起看。** 青岛141次触发、2次失败，累计约4.09美元，每笔约0.0290美元，有效日覆盖80.1%；亚特兰大175次触发、3次失败，累计约4.14美元，每笔约0.0237美元，覆盖55.6%。两者累计仅差约0.0533美元，不足以支持稳定优劣判断。亚特兰大累计略高不意味着单笔更好；从研究复核顺序看，青岛同时具备较低观察失败率、较高单笔代理收益和较好的覆盖。','',
          '**巴拿马城、多伦多、洛杉矶是同一领先梯队的其他候选。** 巴拿马城2/138次失败，单笔约0.0268美元；多伦多、洛杉矶各3次失败，单笔约0.023美元。多伦多较多日期被剔除，首先应查明缺口是否集中于特定时期，而不是直接给它“更稳”的标签。','',
          '**伊斯坦布尔、休斯顿仍有较好的历史表现。** 两者各3次失败，累计约3.10、2.81美元。卡拉奇、深圳、北京、旧金山为中间一组，累计约1.77–1.84美元；台北、特拉维夫稍弱。这里的分组是对主表的解读，没有另外优化阈值或加权评分。','',
          '**翻车更少，不一定单笔收益更高。** 布宜诺斯艾利斯翻车率3.35%，低于马尼拉的3.65%，但其平均显示入场价约96.288¢，高于马尼拉的95.802¢；对应每笔平均代理收益反而更低（约0.0038 vs 0.0058美元）。因此不能只按胜率排序。','',
          '**东京和圣保罗是当前规则下的负值案例。** 东京6/135、圣保罗8/153次失败，累计约−0.27、−2.09美元。这说明“达到95¢”本身不是充分保障；也不能据此说这些城市所有入场规则都不好。之前较晚checkpoint的结果属于另一条策略，不能混用来解释本表。','',
          '## 五、19城合计的首次触发小时分布','',
          '这里按城市触发次数加权，城市组成和月份分布随小时变化。小时分组是条件分布，不是“等到这个小时再买”的策略对照；也不是某小时的因果效应。10–11点包括10点当下已≥95¢的信号，不能解释为它们在10点前从未达到95¢。','',
          '| 当地首次触发小时 | 翻车/触发 | 翻车率 | 累计代理收益$ |', '|---|---:|---:|---:|']
    for g in pooled:L.append(f"| {g['hour']:02}:00–{g['hour']+1:02}:00 | {g['losses']}/{g['signals']} | {100*g['failure_rate']:.2f}% | {g['total_stake_proxy_pnl_usd']:.4f} |")
    L += ['', '11–12点只有38次触发，3次失败便形成7.89%；12–13点为2/157，16–17点为9/504。不能据此直接认定12点或16点最好，更不能因为某城晚间小格子零失败就增加信心。未来若要改变允许入场时间，必须重新按改变后的状态机回放，不能直接删掉不喜欢的小时后称作新策略。','', '## 六、每城每小时完整统计','']
    for region,label,_ in REGIONS:
        rs=sorted([r for r in ranked if r['region']==region],key=lambda r:r['city']['id'])
        L += [f'### {label}', '', '每格：翻车/首次触发（翻车率）。无样本写“—”，不能当作0%风险。','', '| 首次触发时间 | '+' | '.join(r['city']['name_cn'] for r in rs)+' |', '|---|'+'---:|'*len(rs)]
        for i in range(9):
            cells=[]
            for r in rs:
                g=r['groups'][i];cells.append(f"{g['losses']}/{g['signals']}（{100*g['failure_rate']:.2f}%）" if g['signals'] else '—')
            L.append(f'| {i+10:02}:00–{i+11:02}:00 | '+' | '.join(cells)+' |')
        L.append('')
    L += ['## 七、覆盖、缺口与来源', '', '有效覆盖=(触发日+完整监控未触发日)/归档日。剔除由元数据、checkpoint面板缺失/陈旧、监控断档、已停盘等原因构成；不把剔除日补成胜、负或未触发。发现范围之外没有事件的日历日不算归档日。', '', '| 城市 | 市场日期范围 | 归档日 | 有效日 | 未触发 | 剔除 | 有效信号日期范围 |', '|---|---|---:|---:|---:|---:|---|']
    for r in ranked:
        d=r['market_date_range'];sd=r['signal_date_range']
        L.append(f"| {r['city']['name_cn']} | {d['start']}—{d['end']} | {r['archived_days']} | {r['valid_days']} | {r['no_signal_days']} | {r['excluded_days']} | {sd['start']}—{sd['end']} |")
    L += ['', '### 逐城时区、状态和可追溯来源','']
    for r in sorted(ranked,key=lambda r:r['city']['id']):
        bad={k:v for k,v in r['statuses'].items() if k not in ('signal','no_signal_before_end')}
        L.append(f"- **{r['city']['name_cn']}**（ID {r['city']['id']}；{r['city']['timezone']}）：{json.dumps(bad,ensure_ascii=False)}；[摘要]({r['source_summary']})、[单一规则逐日记录]({r['source_hourly']})。")
    L += ['', '## 八、验证结果与尚未完成','',
          '**规范要求：**全样本描述性统计、固定1美元代理收益、唯一赢家、实际closedTime、城市本地时区和显式数据缺口。用户指定的95¢、10:00–19:00与标准60–85¢前端研究分开保存。','',
          '**当前实现与验证：**本汇总从已完成的三个区域逐日记录重新计算，19个城市ID与配置一致；逐城每日唯一、状态分母、逐笔收益公式、九小时组的触发和失败合计均与原10:00网格规则核对一致。没有重新下载数据，也没有生成大型分钟CSV。原网格最优参数及其单一配置逐日回放仍在各城摘要中，本排名统一使用固定10:00规则。相关24项离线测试及git diff --check通过；本次没有新增交易或前端业务逻辑。','',
          '**尚未完成：**1、2、5分钟陈旧阈值敏感性对照；对数据缺口造成的选择偏差的进一步评估；规则版本变化（如台北）分层复核；真实历史ask/费用/滑点验证；跨城相关性和共同资金预算回放；翻车气象归因。95¢前端入口尚未接入，未运行对应前端API和面板验证，不能称为端到端交付。','',
          '**下一步研究顺序：**优先复核青岛、亚特兰大、巴拿马城及其失败日期；同时补查多伦多、洛杉矶的缺口分布。随后对前七名做陈旧阈值敏感性分析，观察有效样本和排序是否明显变化。这个顺序用于研究，不是交易城市清单或资金分配建议。','',
          '复现命令：`python3 scripts/summarize_weather_95_all_cities.py`。机器可读汇总：[ALL_19_CITIES.summary.json](ALL_19_CITIES.summary.json)。','']
    (ROOT/'ALL_19_CITIES_REPORT.md').write_text('\n'.join(L))
    print(json.dumps(totals,ensure_ascii=False))
    print(ROOT/'ALL_19_CITIES_REPORT.md')

if __name__=='__main__':main()
