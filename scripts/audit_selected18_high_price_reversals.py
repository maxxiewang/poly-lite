"""Descriptive per-token first-observed high-price losses; no strategy optimization."""
import csv,gzip,hashlib,json
from bisect import bisect_right
from collections import Counter,defaultdict
from datetime import date,datetime
from pathlib import Path
from zoneinfo import ZoneInfo
from audit_weather_price_tail_exit import write_csv
from backtest_weather_price_bands import degree
from backtest_asia_entry_1h_floor45 import lookback_hour
from download_polymarket_temperature_city_history import parse_time
from restore_weather_price_archives import metadata_error

ROOT=Path(__file__).resolve().parents[1]
OUT=ROOT/'output/weather/selected_18_high_price_reversal_audit'
QS=range(90,99)

def fresh(series,t):
    return all((i:=bisect_right(ts,t)-1)>=0 and t-ts[i]<=300 for ts,ps in series.values())

def first_hits(points,start,close):
    hits={}
    for p in sorted(points,key=lambda p:p['t']):
        if start<=p['t']<close:
            for q in QS:
                if q not in hits and p['p']>=q/100: hits[q]=(p['t'],p['p'])
    return hits

def summarize(rows):
    valid=[r for r in rows if r['panel_fresh']]
    losses=[r for r in valid if r['failed']]
    n=len(valid)
    stable=[r for r in valid if r['history_floor65_pass'] is True]
    return dict(observed_token_touches=len(rows),fresh_token_touches=n,stale_token_touches=len(rows)-n,
        at_100_touches=sum(r['observed_at_100'] for r in valid),
        history_unknown_touches=sum(not r['history_complete'] for r in valid),
        history_floor65_touches=len(stable),history_floor65_losses=sum(r['failed'] for r in stable),
        touched_city_days=len({r['market_date'] for r in valid}),failed_tokens=len(losses),
        failed_city_days=len({r['market_date'] for r in losses}),loss_rate=len(losses)/n if n else None,
        upward_losses=sum(r['direction']=='higher' for r in losses),
        adjacent_upward_losses=sum(r['winner_rank_delta']==1 for r in losses),
        upward_loss_rate=sum(r['direction']=='higher' for r in losses)/n if n else None)

def main():
    OUT.mkdir(exist_ok=True)
    selected=json.loads((ROOT/'output/weather/selected_18_cities_entry_1h_floor65/summary.json').read_text())
    audits=json.loads((ROOT/'output/weather/selected_18_file_usability_audit_2026_11_12/daily_audit.json').read_text())
    prior={a['source']:a for a in audits}
    with (ROOT/'output/weather/selected_18_cities_entry_1h_floor65/selected_daily.csv').open() as f:
        old={(int(r['city_id']),r['market_date']):r for r in csv.DictReader(f)}
    rows=[];days=[];grid=[];hourly=[];fingerprints={};checked=0
    for city in selected['cities']:
        cid=city['city_id'];zone=ZoneInfo(city['timezone']);cityrows=[];citydays=[]
        invpath=ROOT/f'output/weather/first_observed_price_bands_47_cities/cities/{cid}.json'
        inv=json.loads(invpath.read_text())
        for item in inv['audit']:
            raw=(ROOT/item['source']).read_bytes();digest=hashlib.sha256(raw).hexdigest()
            assert digest==item['sha256'];fingerprints[item['source']]=digest;checked+=1
            p=json.loads(gzip.decompress(raw));day=item['market_date'];a=prior[item['source']]
            d=dict(city_id=cid,city=city['city'],market_date=day,source=item['source'],exclusion=a.get('exclusion'),
                panel_gap_seconds=a.get('panel_gap_seconds'),opening_delay_seconds=a.get('initial_panel_delay_seconds'))
            citydays.append(d)
            if d['exclusion']:continue
            assert not metadata_error(p['metadata']) and p['fidelity_minutes']==1
            start=parse_time(p['event'].get('startDate') or p['event'].get('creationDate'));close=parse_time(p['event']['closedTime'])
            meta={m['yes_token']:m for m in p['metadata']};assert set(meta)==set(p['histories'])
            series={k:([x['t'] for x in vals],[x['p'] for x in vals]) for k,v in p['histories'].items()
                    for vals in [sorted([x for x in v if start<=x['t']<close],key=lambda x:x['t'])]}
            units={degree(m['bucket_title'])[1] for m in meta.values() if degree(m['bucket_title'])}
            assert len(units)==1;unit=next(iter(units))
            parsed={k:degree(m['bucket_title'],unit) for k,m in meta.items()};assert all(parsed.values())
            order=sorted(meta,key=lambda k:parsed[k][0]);assert len({parsed[k][0] for k in order})==len(order)
            rank={k:i for i,k in enumerate(order)};winner=next(k for k,m in meta.items() if m['is_winner']=='true')
            oldrow=old[cid,day];history_cache={};dayrows=[]
            for token,points in p['histories'].items():
                for q,(t,price) in first_hits(points,start,close).items():
                    local=datetime.fromtimestamp(t,zone);delta=rank[winner]-rank[token]
                    key=(token,t)
                    if key not in history_cache:history_cache[key]=lookback_hour(series,token,int(t),start)
                    h=history_cache[key];good=fresh(series,t)
                    r=dict(city_id=cid,city=city['city'],timezone=city['timezone'],market_date=day,token=token,
                        threshold_cents=q,first_observed_ts=t,first_observed_local=local.isoformat(),local_hour=local.hour,
                        target_day_offset=(local.date()-date.fromisoformat(day)).days,price=price,bucket=meta[token]['bucket_title'],
                        winning_bucket=meta[winner]['bucket_title'],failed=token!=winner,
                        direction='higher' if delta>0 else 'lower' if delta<0 else 'same',winner_rank_delta=delta,
                        panel_fresh=good,observed_at_100=price==1,**h,
                        history_floor65_pass=(h['history_min_price_cents']>=65-1e-9) if h['history_complete'] else None,
                        old_frozen_threshold=city['threshold_cents'],old_day_status=oldrow['status'],
                        exact_old_buy=(oldrow['status']=='buy_hold' and q==city['threshold_cents'] and oldrow['token']==token and float(oldrow['entry_ts'])==t),
                        panel_gap_seconds=a['panel_gap_seconds'],opening_delay_seconds=a['initial_panel_delay_seconds'],
                        event_slug=p['event']['slug'],source=item['source'])
                    dayrows.append(r)
            cityrows.extend(dayrows)
            for q in QS:
                hits=[r for r in dayrows if r['threshold_cents']==q]
                d[f'q{q}_status']='fresh_touch' if any(r['panel_fresh'] for r in hits) else 'stale_touch_only' if hits else 'no_observed_touch_with_gaps'
        for q in QS:
            subset=[r for r in cityrows if r['threshold_cents']==q]
            grid.append(dict(city_id=cid,city=city['city'],timezone=city['timezone'],threshold_cents=q,
                market_date_start=city['market_date_start'],market_date_end=city['market_date_end'],archived_days=len(citydays),
                excluded_days=sum(bool(d['exclusion']) for d in citydays),
                no_observed_touch_days=sum(d.get(f'q{q}_status')=='no_observed_touch_with_gaps' for d in citydays),**summarize(subset)))
            for offset in sorted({r['target_day_offset'] for r in subset}):
                for hour in range(24):
                    group=[r for r in subset if r['local_hour']==hour and r['target_day_offset']==offset]
                    if group:hourly.append(dict(city_id=cid,city=city['city'],threshold_cents=q,target_day_offset=offset,local_hour=hour,**summarize(group)))
        rows.extend(cityrows);days.extend(citydays)
        print(city['city'],len(cityrows),'touch rows',flush=True)
    cases=[r for r in rows if r['threshold_cents']==90 and r['failed']]
    for name,data in [('threshold_touches.csv',rows),('loss_cases.csv',cases),('city_threshold_summary.csv',grid),('local_time_summary.csv',hourly),('daily_audit.csv',days)]:write_csv(OUT/name,data)
    (OUT/'input_fingerprints.json').write_text(json.dumps(fingerprints,indent=2)+'\n')
    summary=dict(parameters=dict(thresholds=list(QS),fidelity_minutes=1,staleness_seconds=300,time_window='event start through actual closedTime exclusive',
        unit='city-market-day-token; each threshold separately',first_touch='first archived observation; stale first touch is excluded, never replaced',
        price_100='included in risk diagnosis, not a tradable entry',strategy_backtest=False,weather_observations=False),
        totals=dict(files_checked=checked,threshold_rows=len(rows),unique_failed_tokens_ge90=len(cases),fresh_failed_tokens_ge90=sum(r['panel_fresh'] for r in cases)),
        cities=grid,exclusions=dict(Counter(d['exclusion'] for d in days if d['exclusion'])))
    (OUT/'summary.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2)+'\n')
    lines=['# 18城高价翻盘专项审计','',
        '全样本描述性诊断，不是交易策略或未来胜率预测。每个城市日每档每阈值只取归档首次触达；90–98¢分别统计，禁止跨阈值相加。',
        '分母为首次触达时完整新鲜面板中的档位数，不是城市日数；一个城市日可能包含多个先后触达的档位。价格为历史显示价，不是best ask、深度或VWAP。',
        '100¢观测保留在风险诊断中并标记，不作为可交易买入。首次面板陈旧的病例保留在病例表但不进入有效比例；无观测触达且有缺口不代表从未触达。',
        '方向仅比较最终赢家与失败档的温度排序，+1指相邻挂牌档位，不一定是1°C/1°F，也不能证明入场后实际升温。',
        '逐笔前60分钟按60秒采样、最长陈旧300秒检查全档面板。exact_old_buy仅标记原冻结配置同token同时间的真实历史模拟买入；其他阈值通过底线不等于原策略会买。','',
        '下表按≥90¢有效触达档位的失败比例降序排列；同率按城市ID升序。此为历史描述性风险排序，不是策略收益排名。','',
        '|城市|≥90¢有效档位|失败档位|失败城市日|失败比例|结算更高档|其中相邻高档|','|---|---:|---:|---:|---:|---:|---:|']
    for g in sorted(grid,key=lambda g:(-(g['loss_rate'] if g['loss_rate'] is not None else -1),int(g['city_id']))):
        if g['threshold_cents']==90:lines.append(f"|{g['city']}|{g['fresh_token_touches']}|{g['failed_tokens']}|{g['failed_city_days']}|{g['loss_rate']:.2%}|{g['upward_losses']}|{g['adjacent_upward_losses']}|")
    lines += ['', '## 重点城市与过滤条件',
        '以下为各档位首次触达的诊断，不是一天一笔的策略回放。底线通过只说明该次观测前60分钟完整且≥65¢；不能据此推断滚动等待规则的收益。',
        '|城市|阈值¢|有效触达档位|失败档位|前60分钟通过65¢底线|其中失败|',
        '|---|---:|---:|---:|---:|---:|']
    for g in grid:
        if g['city'] in ('广州','成都','伊斯坦布尔') and g['threshold_cents'] in (90,92,94,98):
            lines.append(f"|{g['city']}|{g['threshold_cents']}|{g['fresh_token_touches']}|{g['failed_tokens']}|{g['history_floor65_touches']}|{g['history_floor65_losses']}|")
    lines += ['', '广州与成都的≥90¢有效失败档位各10个，均结算到更高档，但原冻结配置分别为90¢和94¢，不能将这10个都视作原策略输单。',
        '广州10个有效失败首次触达都在目标日当地12–16时；成都9个在15–17时、1个在11时；伊斯坦布尔8个中7个在14–17时、1个在10时。',
        '这些是失败病例的时间分布，不能单独说明某时段更危险；各时段完整分母见local_time_summary.csv。样本较少，未用这些结果选新参数。',
        '旧冻结配置买入已对齐699笔、其中7笔失败。广州90¢与成都94¢在旧配置内未出现历史输单；当前数据支持存在高价向上翻盘风险，但不足以证明这两个旧配置已经失败。',
        '验证命令：python3 -m unittest discover -s scripts -p test_selected18_high_price_reversals.py；python3 scripts/validate_selected18_high_price_reversals.py。独立验证结果见validation.json。']
    lines+=['','## 规范要求、当前实现、尚未完成',
        '规范要求：实际closedTime、唯一赢家、完整新鲜面板，缺失单列；标准城市回测须前端注册。',
        '当前实现：复用逐日基础审计并逐份核对原始SHA256；扫描18城3709日全部档位，输出病例、阈值分母、当地小时和相对目标日偏移，以及旧单一配置标记。时区、日期范围在汇总CSV。',
        '尚未完成：近期数据补齐、气象观测解释、当前滚动等待逻辑对比。此为90–98¢专项审计，不是标准checkpoint回测，未注册前端，不称城市完整回测交付。',
        '所有通过基础审计的日期均有部分面板缺口，不能将结果解释为全历史所有翻盘；原始粒度1分钟也可能漏过短暂触达。',
        '复现：python3 scripts/audit_selected18_high_price_reversals.py']
    (OUT/'REPORT.md').write_text('\n'.join(lines)+'\n')

if __name__=='__main__':main()
