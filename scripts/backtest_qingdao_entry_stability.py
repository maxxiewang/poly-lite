#!/usr/bin/env python3
"""Price-only, as-of-entry history filters; all accepted positions settle."""
import gzip
import hashlib
import json
import math
from bisect import bisect_right
from collections import Counter
from datetime import datetime

from audit_weather_price_tail_exit import ROOT, audit_day, write_csv
from backtest_weather_tail_exit import trade_row
from generate_polymarket_weather_city_starts import market_date_from_slug

OUT = ROOT / 'output/weather/qingdao_92_entry_stability'
WINDOWS = (60, 120, 180)


def history_features(histories, token, entry_ts, entry_price, start):
    """Sample strictly before entry; never backfill using later observations."""
    series = {key: sorted({(p['t'], p['p']) for p in values if start <= p['t'] <= entry_ts})
              for key, values in histories.items()}
    times = {k: [p[0] for p in v] for k, v in series.items()}
    samples = []
    for t in range(entry_ts - 180*60, entry_ts, 60):
        panel = {}
        if t >= start:
            for key, ts in times.items():
                i = bisect_right(ts, t) - 1
                if i < 0 or t - ts[i] > 300:
                    break
                panel[key] = series[key][i][1]
        if len(panel) != len(series) or token not in panel:
            samples.append(None)
            continue
        p = panel[token]
        # Worst rank among price ties: no arbitrary ID/temperature tie-break benefits.
        rank = 1 + sum(price >= p for key, price in panel.items() if key != token)
        samples.append((p, rank))
    features = {}
    for minutes in WINDOWS:
        window = samples[-minutes:]
        valid = [x for x in window if x is not None]
        complete = len(valid) == minutes
        m = dict(complete=complete, observed_minutes=len(valid), required_minutes=minutes)
        if complete:
            prices = [x[0] for x in window]
            running_max = prices[0]
            largest_drop = 0.0
            for p in prices:
                running_max = max(running_max, p)
                largest_drop = max(largest_drop, running_max - p)
            m.update(min_price_cents=min(prices)*100, max_price_cents=max(prices)*100,
                     worst_rank=max(x[1] for x in window),
                     top2_fraction=sum(x[1]<=2 for x in window)/minutes,
                     top3_fraction=sum(x[1]<=3 for x in window)/minutes,
                     above45_fraction=sum(p>=.45 for p in prices)/minutes,
                     max_pre_entry_drawdown_cents=largest_drop*100,
                     entry_rise_5m_cents=(entry_price-window[-5][0])*100)
        features[minutes] = m
    return features


def rules():
    result = [dict(id='baseline', minutes=0, rank=None, floor=None)]
    for minutes in WINDOWS:
        result.extend(dict(id=f'top{k}_{minutes}m', minutes=minutes, rank=k, floor=None) for k in (2,3))
        result.extend(dict(id=f'floor{floor}_{minutes}m', minutes=minutes, rank=None, floor=floor) for floor in (35,45,55))
        result.extend(dict(id=f'top{k}_floor{floor}_{minutes}m', minutes=minutes, rank=k, floor=floor)
                      for k in (2,3) for floor in (35,45,55))
    for fast in (False, True):
        result.append(dict(id='top3_floor45_120m_dd20'+('_rise20' if fast else ''), minutes=120,
                           rank=3, floor=45, max_drawdown=20, max_entry_rise=20 if fast else None))
    return result


def failure_reasons(features, rule):
    if not rule['minutes']:
        return []
    m = features[rule['minutes']]
    if not m['complete']:
        return ['unknown_history']
    failed = []
    if rule['rank'] and m['worst_rank'] > rule['rank']:
        failed.append('rank_not_stable')
    if rule['floor'] is not None and m['min_price_cents']+1e-9 < rule['floor']:
        failed.append('price_below_floor')
    if rule.get('max_drawdown') is not None and m['max_pre_entry_drawdown_cents'] > rule['max_drawdown']+1e-9:
        failed.append('prior_price_whipsaw')
    if rule.get('max_entry_rise') is not None and m['entry_rise_5m_cents'] > rule['max_entry_rise']+1e-9:
        failed.append('entry_price_surge')
    return failed


def label(rule):
    if not rule['minutes']:
        return '不加历史筛选'
    parts=[]
    if rule['rank']:parts.append(f"一直前{rule['rank']}")
    if rule['floor'] is not None:parts.append(f"一直≥{rule['floor']}¢")
    if rule.get('max_drawdown') is not None:parts.append(f"回看最大回落≤{rule['max_drawdown']}¢")
    if rule.get('max_entry_rise') is not None:parts.append(f"入场前5分钟涨幅≤{rule['max_entry_rise']}¢")
    return f"前{rule['minutes']}分钟："+'、'.join(parts)


def write_report(summary, day_rows):
    grid=summary['grid'];by_id={r['id']:r for r in grid};n=summary['common_days']
    losses=[r for r in day_rows if r['status']=='trade' and not r['final_winner']]
    featured=['baseline','top2_60m','top3_120m','floor35_60m','floor45_60m',
              'top3_floor45_120m','top3_floor45_180m','top3_floor45_120m_dd20','top3_floor45_120m_dd20_rise20']
    r45=by_id['floor45_60m']
    lines=['# 青岛：入场前热门程度与价格稳定性实验', '',
        '## 对用户截图与假设的分析', '',
        '本轮取消所有止损，仍在归档首次≥92¢且<100¢时判断是否入场，接受后持有到结算。不合格就跳过该日，不在后来图形变漂亮后重挑入场。', '',
        '截图单独一条价格线不能说明它在所有互斥温度档中的排名，也没有可核实的城市、日期、档位和可读时间轴，不能确认它对应哪一天。图中冲高前反复大幅回落，提示需要区分“此前是热门档”“此前绝对价格不低”和“此前价格波动不大”。前三/前二不等于稳定，也不等于未来赢家。', '',
        '若选定回看窗口包括截图中的20–40¢低点，“全窗口≥45¢”会拒绝；若该低点已在窗口之外，这条条件可能通过。图后的暴跌不参与任何入场条件。', '',
        '## 可回放定义', '',
        '- 判断对象始终是该规则在首次触达92¢时选中的同一YES token，不用最终赢家倒选档位。',
        '- 回看窗口分别为入场前60/120/180分钟，窗口为[入场−W, 入场)，每60秒采样一次；不把刚冲到92¢的入场点放进“过去稳定”统计。',
        '- 每个采样点只读取不晚于当时的最后价格，所有温度档都必须有价格且最长陈旧300秒，禁止用未来价格补齐；窗口不完整时标记未知、剔除，不计为过滤成功或零收益。',
        '- 排名为显示价降序，价格并列时取最差可能排名。例如三档并列最高都按第3名判定，不能靠城市/温度ID顺序挑有利名次。',
        '- “一直前二/前三”指窗口全部采样点都满足；“一直≥35/45/55¢”指窗口最小值达到下限，不是曾经达到过。这里的“一直”仅限归档的每分钟采样代理，不能保证采样间真实连续价格。',
        '- 另设两组探索条件：前120分钟前三且≥45¢，并要求窗口内最大峰到谷回落≤20¢；再加一组入场价相对5分钟前涨幅≤20¢。这些条件在入场当时可计算，不能保证一定规避所有冲高失败。',
        '- 总计36个预设组合，含无筛选基线、排名、价格下限、二者组合及上述波动条件。只按固定1 USD名义投入的累计显示价代理美元排序，同时给每笔平均值；不是预测验证或未来胜率承诺。', '',
        '## 数据覆盖与缺口', '',
        f"覆盖{summary['archived_days']}个青岛市场日，{summary['market_date_range']['start']}至{summary['market_date_range']['end']}，Asia/Shanghai，{summary['price_points']:,}个原始返回价格点，请求粒度1分钟。原事件清单与源文件SHA256逐项核对。", '',
        f"此前入场面板新鲜且无日期异常的候选为{summary['base_observable_days']}日。完整回看60/120/180分钟分别有{summary['coverage_by_window'][60]}/{summary['coverage_by_window'][120]}/{summary['coverage_by_window'][180]}日。主表统一使用全部窗口都完整的{n}日，各条件不另选日期。", '',
        f"其余{summary['base_observable_days']-n}个原可入场日不参与主表，其中有{sum(r['market_date'] not in summary['common_dates'] for r in losses)}个最终输单；不能把这些资料缺失的输单算成条件识别成功。本轮不再要求入场后止损报价完整，所以日期也不同于此前126/124日止损比较，收益不可直接相减。", '',
        '原始176日的基础排除原因为：'+json.dumps(summary['baseline_exclusions'],ensure_ascii=False)+'。开盘左截断依然保留，信号只叫“归档首次观测”；窗口完整不证明开盘以来没有更早触价。', '',
        '## 同一组日期的主要比较', '',
        '| 条件 | 入场笔数 | 保留输单 | 拦截输单 | 放弃赢家 | 累计代理USD | 每笔平均USD |',
        '|---|---:|---:|---:|---:|---:|---:|']
    for key in featured:
        r=by_id[key];mean='—' if r['mean_trade_proxy_usd'] is None else f"{r['mean_trade_proxy_usd']:+.4f}"
        lines.append(f"| {label(r)} | {r['trades']} | {r['retained_losers']} | {r['avoided_losers']} | {r['skipped_winners']} | {r['total_stake_proxy_pnl_usd']:+.4f} | {mean} |")
    lines += ['',
        '### 结论与代价', '',
        f"排名条件单独未拦截主表中的3笔输单，它们在前1–3小时本来就一直位于前二。前1小时全程≥45¢拦截{r45['avoided_losers']}笔输单，但放弃{r45['skipped_winners']}笔赢家：节省代理损失{r45['saved_losing_proxy_usd']:.4f} USD，同时放弃赢家代理收益{r45['forgone_winning_proxy_usd']:.4f} USD，累计比基线少{(-r45['delta_vs_baseline']):.4f} USD。", '',
        '该45¢条件提高了已入场笔的平均代理收益，并减少交易次数，但没有提高本样本累计代理收益。“本样本留下的交易没有输单”不是未来100%胜率。延长至2/3小时、再叠加波动条件会进一步减少机会，不能因为图形看着更稳就认定更赚钱。', '',
        '在前1小时45¢下限的样本中再叠加前二/前三，选出的日期相同；这两项不是两份独立证据。35¢下限更宽松，保留更多交易但仍有输单。可以把1小时35/45¢底线与最大回落视为后续研究候选，尚不能定为实盘最优条件。', '',
        '## 历史输单在入场前是什么样', '',
        '| 市场日期 | 入场档位 | 入场价¢ | 前1h最差排名 | 前1h最低价¢ | 前1h最大回落¢ | 入场相对5分钟前上涨¢ | 完整3h回看 |',
        '|---|---|---:|---:|---:|---:|---:|---|']
    for r in losses:
        complete=r['w60_complete']
        def f(key):return f"{r[key]:g}" if complete else '未知'
        lines.append(f"| {r['market_date']} | {r['bucket']} | {r['entry_price']*100:g} | {f('w60_worst_rank')} | {f('w60_min_price_cents')} | {f('w60_max_pre_entry_drawdown_cents')} | {f('w60_entry_rise_5m_cents')} | {'是' if r['w180_complete'] else '否'} |")
    lines += ['',
        '例如05-29入场前1小时一直前二，但最低只有34¢，此前最大回落50.5¢，入场相对5分钟前上跳36¢。这是可在入场时发现的类似风险形态，排名条件本身会放行；不表示用户截图就是这一天。07-01也有完整1小时特征，但2/3小时有缺口，未纳入主表。05-20连1小时都不完整，不能说被价格条件成功识别。', '',
        '## 选定配置与逐日回放', '',
        f"按累计美元代理收益排序，选定单一配置为{summary['selected_rule']['id']}：不加历史过滤。selected_daily.csv覆盖全部176日，仅该配置，含BUY/跳过/未知状态、实际观测入场价、结算值及共同样本标记。未把不同条件的交易叠加为同一策略。36组排序与各自决策均留在CSV以便复核。", '',
        '## 尚未完成与结果边界', '',
        '固定每笔1 USD，入场价p采用实际首次显示价而非92¢门槛，接受后持有到期，代理收益y/p−1。条件明确不符且数据完整才记为跳过、收益0；数据缺失为未知、收益空值。没有止损、不重入、不复投。', '',
        '此为全样本描述性参数比较，没有训练/样本外拆分。筛掉输单与放弃赢家都来自同一批历史，不能将参数枚举包装成预测验证。数据可观察性可能造成筛选偏差。没有订单簿、best ask、深度、费用/滑点，不能验证真实入场或可成交收益；价格稳定也不等于实际温度稳定或未来不再反转。', '',
        '没有新增前端注册、部署或交易；该用户指定实验不是标准60–85¢ checkpoint摘要，不替代标准城市回测，不作为前端端到端交付。', '',
        '## 复现与验证', '',
        '`python3 scripts/backtest_qingdao_entry_stability.py`；`python3 scripts/validate_weather_entry_stability.py`；`python3 -m unittest discover -s scripts -p "test_weather_entry_stability.py"`。', '',
        '独立验证以全局时间戳更新流重新回放入场前面板，核对排名、价格下限、波动与每个过滤决策、累计和平均美元代理收益。未运行前端和全仓测试：未修改应用代码。', '',
        '[完整摘要](summary.json) · [36条件网格](grid.csv) · [逐日入场前特征](entry_features.csv) · [5个历史输单特征](baseline_loss_cases.csv) · [逐条件决策](candidate_decisions.csv) · [选定单一配置逐日回放](selected_daily.csv) · [验证结果](validation.json)', '']
    (OUT/'REPORT.md').write_text('\n'.join(lines))


def main():
    source = json.loads((ROOT/'output/weather/first_observed_price_bands_47_cities/cities/49.json').read_text())
    manifest = json.loads((ROOT/'output/weather/consensus_95_10_19/qingdao/events.json').read_text())
    assert {market_date_from_slug(e).isoformat() for e in manifest['events']} == {a['market_date'] for a in source['audit']}
    day_rows, features_by_date, audits = [], {}, []
    for i, item in enumerate(source['audit'], 1):
        raw = (ROOT/item['source']).read_bytes()
        assert hashlib.sha256(raw).hexdigest() == item['sha256']
        payload = json.loads(gzip.decompress(raw))
        assert market_date_from_slug(payload['event']).isoformat() == item['market_date']
        audit, candidates = audit_day(payload, item['market_date'], stops=())
        audit.update(source=item['source'], sha256=item['sha256'])
        audits.append(audit)
        candidate = next((r for r in candidates if r['threshold_cents']==92), None)
        row = trade_row(audit, candidate, 92, None)
        if row['status']=='trade':
            start = int(datetime.fromisoformat(audit['start_local']).timestamp())
            features = history_features(payload['histories'], row['token'], row['entry_ts'], row['entry_price'], start)
            features_by_date[row['market_date']] = features
            for minutes, m in features.items():
                row.update({f'w{minutes}_{k}':v for k,v in m.items()})
        day_rows.append(row)
        if i%40==0:
            print(f'features {i}/{len(source["audit"])}',flush=True)
    common = {day for day, f in features_by_date.items() if all(f[w]['complete'] for w in WINDOWS)}
    assert common
    configs = rules()
    baseline = math.fsum(r['stake_proxy_pnl_usd'] for r in day_rows if r['market_date'] in common)
    grid, decisions = [], []
    for rule in configs:
        accepted, skipped = [], []
        for row in day_rows:
            day = row['market_date']
            reasons = failure_reasons(features_by_date[day], rule) if day in features_by_date else [row['reason']]
            status = 'excluded' if day not in features_by_date or 'unknown_history' in reasons else 'skip_filter' if reasons else 'buy_hold'
            pnl = row['stake_proxy_pnl_usd'] if status=='buy_hold' else 0.0 if status=='skip_filter' else None
            decisions.append(dict(market_date=day, rule_id=rule['id'], status=status,
                                  reasons=';'.join(reasons), in_common_cohort=day in common,
                                  entry_local=row.get('entry_local'), entry_price=row.get('entry_price'),
                                  token=row.get('token'), bucket=row.get('bucket'), final_winner=row.get('final_winner'),
                                  exit_local=row.get('exit_local') if status=='buy_hold' else None,
                                  exit_price=row.get('exit_price') if status=='buy_hold' else None,
                                  stake_proxy_pnl_usd=pnl, baseline_proxy_pnl_usd=row['stake_proxy_pnl_usd']))
            if day in common:
                (accepted if status=='buy_hold' else skipped).append(row)
        n=len(accepted)
        pnl=math.fsum(r['stake_proxy_pnl_usd'] for r in accepted)
        grid.append(dict(**rule, common_days=len(common), trades=n, skipped=len(skipped),
                         total_stake_proxy_pnl_usd=pnl, mean_trade_proxy_usd=pnl/n if n else None,
                         mean_common_day_proxy_usd=pnl/len(common),
                         retained_losers=sum(not r['final_winner'] for r in accepted),
                         avoided_losers=sum(not r['final_winner'] for r in skipped),
                         skipped_winners=sum(r['final_winner'] for r in skipped),
                         saved_losing_proxy_usd=-math.fsum(r['stake_proxy_pnl_usd'] for r in skipped if not r['final_winner']),
                         forgone_winning_proxy_usd=math.fsum(r['stake_proxy_pnl_usd'] for r in skipped if r['final_winner']),
                         delta_vs_baseline=pnl-baseline))
    grid.sort(key=lambda r:(-r['total_stake_proxy_pnl_usd'],-r['trades'],r['id']))
    best=grid[0]
    selected=[r for r in decisions if r['rule_id']==best['id']]
    summary=dict(city=source['city'], market_date_range=source['market_date_range'], archived_days=len(audits),
                 price_points=sum(a['source_price_points'] for a in audits),
                 parameters=dict(entry_threshold_cents=92, exit='hold_to_settlement', stake_usd=1,
                     lookback_minutes=WINDOWS, rank_caps=[2,3], price_floors_cents=[35,45,55],
                     sample_seconds=60, max_staleness_seconds=300, window='[entry-W, entry), entry excluded',
                     tied_rank='worst possible rank', reentry=False, skip_day_on_failed_first_entry=True,
                     weather_inputs=False, historical_display_price_only=True),
                 base_observable_days=len(features_by_date), common_days=len(common), common_dates=sorted(common),
                 coverage_by_window={w:sum(f[w]['complete'] for f in features_by_date.values()) for w in WINDOWS},
                 baseline_total_proxy_usd=baseline, grid=grid, selected_rule=best,
                 baseline_exclusions=dict(Counter(r['reason'] for r in day_rows if r['status']!='trade')))
    OUT.mkdir(parents=True,exist_ok=True)
    write_csv(OUT/'entry_features.csv',day_rows)
    write_csv(OUT/'daily_audit.csv',audits)
    write_csv(OUT/'grid.csv',grid)
    write_csv(OUT/'candidate_decisions.csv',decisions)
    write_csv(OUT/'selected_daily.csv',selected)
    write_csv(OUT/'baseline_loss_cases.csv',[r for r in day_rows if r['status']=='trade' and not r['final_winner']])
    (OUT/'summary.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2)+'\n')
    write_report(summary,day_rows)
    print(json.dumps({k:summary[k] for k in ['base_observable_days','common_days','coverage_by_window','baseline_total_proxy_usd','selected_rule']},ensure_ascii=False,indent=2))


if __name__=='__main__':
    main()
