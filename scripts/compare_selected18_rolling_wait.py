"""Conditional, paired display-price replay of first-touch versus rolling wait.

Anchors at the old rule's first archived signal; requires a proven crossing.
Not a reproduction of live ask quotes, discovery, execution or network recovery.
"""
import csv,gzip,hashlib,json,math
from bisect import bisect_left,bisect_right
from collections import Counter
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo
from audit_weather_price_tail_exit import intervals,intersect,write_csv
from backtest_asia_entry_1h_floor45 import lookback_hour
from download_polymarket_temperature_city_history import parse_time

ROOT=Path(__file__).resolve().parents[1]
OUT=ROOT/'output/weather/selected_18_first_vs_rolling_wait'

def quote(series,token,t):
    ts,ps=series[token];i=bisect_right(ts,t)-1
    return ps[i] if i>=0 and t-ts[i]<=300 else None

def proven_cross(series,token,t,q):
    ts,ps=series[token];i=bisect_left(ts,t)-1
    return i>=0 and t-ts[i]<=300 and ps[i]<q and quote(series,token,t)>=q

def continuous_until(series,start,close):
    panel=[(start,close)]
    for ts,ps in series.values():
        panel=intersect(panel,intervals(zip(ts,ps),start,close))
    return next((b for a,b in panel if a<=start<b),start)

def replay(series,token,anchor,start,close,q,tick_seconds=60):
    if not proven_cross(series,token,anchor,q):return dict(status='excluded',reason='initial_cross_not_proven')
    hist=lookback_hour(series,token,int(anchor),start)
    if not hist['history_complete']:return dict(status='excluded',reason='initial_history_incomplete')
    until=continuous_until(series,anchor,close)
    if until<=anchor:return dict(status='excluded',reason='initial_panel_incomplete')
    def buy(k,t,kind,cancelled,crosses):
        return dict(status='buy',reason=kind,token=k,entry_ts=t,entry_price=quote(series,k,t),
                    cancelled_waits=cancelled,subsequent_crossings=crosses,monitor_until=until)
    if hist['history_min_price_cents']>=65-1e-9:return buy(token,anchor,'initial_qualified',0,0)
    waiting=token;cancelled=crosses=0
    # Event updates preserve sub-minute crossings; timer ticks permit no-new-quote waiting.
    changes={}
    for k,(ts,ps) in series.items():
        lo=bisect_right(ts,anchor);hi=bisect_left(ts,min(until,close))
        for i in range(lo,hi):changes.setdefault(ts[i],{})[k]=ps[i]
    for t in range(int(anchor)+tick_seconds,int(min(until,close)),tick_seconds):changes.setdefault(t,{})
    latest={k:quote(series,k,anchor) for k in series}
    for t,updates in sorted(changes.items()):
        hits=[k for k,p in updates.items() if latest[k] is not None and latest[k]<q<=p]
        if waiting in updates and updates[waiting]<q:waiting=None;cancelled+=1
        latest.update(updates)
        if waiting is not None:
            # Production waits on its timer, not every unrelated token update.
            if (t-anchor)%tick_seconds:continue
            h=lookback_hour(series,waiting,int(t),start)
            if not h['history_complete']:return dict(status='excluded',reason='waiting_history_incomplete')
            if h['history_min_price_cents']>=65-1e-9 and q<=latest[waiting]<1:
                return buy(waiting,t,'rolling_window',cancelled,crosses)
        elif hits:
            crosses+=len(hits)
            if len(hits)!=1:continue
            k=hits[0];h=lookback_hour(series,k,int(t),start)
            if not h['history_complete']:return dict(status='excluded',reason='recross_history_incomplete')
            if latest[k]==1:return dict(status='no_buy',reason='recross_at_100_consumed',cancelled_waits=cancelled,subsequent_crossings=crosses)
            if h['history_min_price_cents']>=65-1e-9:return buy(k,t,'qualified_recross',cancelled,crosses)
            waiting=k
    if until<close:return dict(status='excluded',reason='monitoring_panel_gap',monitor_until=until)
    return dict(status='no_buy',reason='no_qualification_before_actual_close',cancelled_waits=cancelled,subsequent_crossings=crosses)

def read(path):
    with path.open() as f:return list(csv.DictReader(f))

def stats(rows,prefix):
    buys=[r for r in rows if r[prefix+'_status']=='buy']
    total=math.fsum(r[prefix+'_pnl'] for r in buys)
    return dict(trades=len(buys),losses=sum(r[prefix+'_failed'] for r in buys),total_proxy_usd=total,mean_proxy_usd=total/len(buys) if buys else None)

def main():
    OUT.mkdir(exist_ok=True)
    selection=json.loads((ROOT/'output/weather/selected_18_cities_entry_1h_floor65/summary.json').read_text())
    old={(int(r['city_id']),r['market_date']):r for r in read(ROOT/'output/weather/selected_18_cities_entry_1h_floor65/selected_daily.csv')}
    allrows=[];citystats=[];hashes={}
    for city in selection['cities']:
        cid=city['city_id'];zone=ZoneInfo(city['timezone']);q=city['threshold_cents']/100
        inv=json.loads((ROOT/f'output/weather/first_observed_price_bands_47_cities/cities/{cid}.json').read_text());rows=[]
        for item in inv['audit']:
            day=item['market_date'];o=old[cid,day]
            r=dict(city_id=cid,city=city['city'],timezone=city['timezone'],market_date=day,threshold_cents=city['threshold_cents'],source=item['source'],
                old_source_status=o['status'],old_source_reason=o['reason'],paired=False,
                old_status='buy' if o['status']=='buy_hold' else 'no_buy' if o['status']=='skip_filter' else 'excluded',
                old_pnl=float(o['stake_proxy_pnl_usd']) if o['stake_proxy_pnl_usd'] else None,
                old_failed=o['final_winner']=='False' if o['status']=='buy_hold' else False,
                old_token=o['token'],old_entry_local=o['entry_local'],old_entry_price=o['entry_price'])
            rows.append(r)
            if o['status']=='excluded':r.update(new_status='excluded',new_reason='old_rule_unknown');continue
            raw=(ROOT/item['source']).read_bytes();digest=hashlib.sha256(raw).hexdigest();assert digest==item['sha256'];hashes[item['source']]=digest
            p=json.loads(gzip.decompress(raw));start=parse_time(p['event'].get('startDate') or p['event'].get('creationDate'));close=parse_time(p['event']['closedTime'])
            series={k:([x['t'] for x in vals],[x['p'] for x in vals]) for k,v in p['histories'].items()
                    for vals in [sorted([x for x in v if start<=x['t']<close],key=lambda x:x['t'])]}
            result=replay(series,o['token'],int(float(o['entry_ts'])),start,close,q)
            r.update({'new_'+k:v for k,v in result.items()});r['paired']=result['status']!='excluded'
            if result['status']=='buy':
                winner=next(m['yes_token'] for m in p['metadata'] if m['is_winner']=='true');assert sum(m['is_winner']=='true' for m in p['metadata'])==1
                r.update(new_failed=result['token']!=winner,new_pnl=int(result['token']==winner)/result['entry_price']-1,
                    new_entry_local=datetime.fromtimestamp(result['entry_ts'],zone).isoformat(),
                    new_bucket=next(m['bucket_title'] for m in p['metadata'] if m['yes_token']==result['token']),
                    delay_minutes=(result['entry_ts']-float(o['entry_ts']))/60)
            else:r.update(new_failed=False,new_pnl=0 if r['paired'] else None)
            if r['paired']:
                r['difference']='same_buy' if r['old_status']=='buy' and result['status']=='buy' else 'added_buy' if result['status']=='buy' else 'both_no_buy'
                if r['old_status']=='buy':assert result['status']=='buy' and result['token']==o['token'] and result['entry_ts']==float(o['entry_ts']) and abs(r['new_pnl']-r['old_pnl'])<1e-12
        paired=[r for r in rows if r['paired']];a=stats(paired,'old');b=stats(paired,'new')
        g=dict(city_id=cid,city=city['city'],threshold_cents=city['threshold_cents'],timezone=city['timezone'],start=city['market_date_start'],end=city['market_date_end'],
            archived_days=len(rows),paired_days=len(paired),excluded_days=len(rows)-len(paired),
            **{'old_'+k:v for k,v in a.items()},**{'new_'+k:v for k,v in b.items()},
            added_trades=b['trades']-a['trades'],added_losses=b['losses']-a['losses'],delta_proxy_usd=b['total_proxy_usd']-a['total_proxy_usd'])
        citystats.append(g);allrows.extend(rows);print(city['city'],g['paired_days'],g['added_trades'],g['added_losses'],flush=True)
    write_csv(OUT/'paired_daily.csv',allrows);write_csv(OUT/'city_comparison.csv',citystats)
    added=[r for r in allrows if r.get('difference')=='added_buy'];write_csv(OUT/'added_trades.csv',added);write_csv(OUT/'added_losses.csv',[r for r in added if r['new_failed']])
    exclusions=Counter(r['new_reason'] if r['old_source_status']!='excluded' else 'old:'+r['old_source_reason'] for r in allrows if not r['paired'])
    paired=[r for r in allrows if r['paired']]
    summary=dict(parameters=dict(cities='original 18 frozen thresholds, including 4 removed from current production',stake_usd=1,fidelity_minutes=1,max_staleness_seconds=300,
        history_floor_cents=65,history_minutes=60,timer_seconds=60,stop='actual closedTime exclusive',
        anchor='old first archived signal with prior <=300s below-threshold observation',
        shared_history_filter='full-panel history required (stricter than production target-token history)',
        monitoring='exclude upon first full-panel freshness gap before decision',
        caveat='conditional rolling-wait proxy, NOT full production replay; no executable asks, discovery, network recovery, budget, cap, fees or slippage'),
        totals=dict(archived_days=len(allrows),paired_days=len(paired),old=stats(paired,'old'),new=stats(paired,'new')),
        exclusions=dict(exclusions),cities=citystats)
    (OUT/'summary.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2)+'\n');(OUT/'input_fingerprints.json').write_text(json.dumps(hashes,indent=2)+'\n')
    files=['next/weather-entry/strategy.ts','next/weather-entry/price-history.ts','next/scripts/weather-entry-worker.ts','output/weather/selected_18_cities_entry_1h_floor65/selected_daily.csv']
    (OUT/'logic_fingerprints.json').write_text(json.dumps({f:hashlib.sha256((ROOT/f).read_bytes()).hexdigest() for f in files},indent=2)+'\n')
    lines=['# 18城首次放弃与滚动等待：同样本显示价代理对比','',
        f"在{len(paired)}个成对城市日上：旧规则{summary['totals']['old']['trades']}笔/{summary['totals']['old']['losses']}输；等待规则{summary['totals']['new']['trades']}笔/{summary['totals']['new']['losses']}输。",
        f"旧累计代理USD {summary['totals']['old']['total_proxy_usd']:.4f}，每笔{summary['totals']['old']['mean_proxy_usd']:.4f}；等待累计代理USD {summary['totals']['new']['total_proxy_usd']:.4f}，每笔{summary['totals']['new']['mean_proxy_usd']:.4f}。",
        '比较使用旧配置全部可判断日期，不限于原报告九阈值共同日期，因此旧笔数为699而非原主表笔数。等待后买入可能发生在目标日之后，未人为限制当地17时，因为本次复现原特殊实验的实际closedTime截止。',
        '新增成交机会伴随新增亏损；累计代理收益与每笔代理收益应同时看，不能把交易变多直接解释为策略更优。结果不支持推断当前实盘会成交这些机会。','',
        '## 口径与实现边界',
        '这是隔离滚动等待影响的条件回放，不是当前实盘完整复现。固定原18城及门槛，包含已撤掉的4城，不更改生产配置。每城日最多一笔，持有至唯一赢家结算，每笔1 USD，代理收益=y/p−1。',
        '起点为旧规则首次归档信号，必须有300秒内门槛下方的前一观测以确认跨越。初始即合格者两套规则相同；初始底线不合格者新版保留等待，每60秒检查滚动窗口。跌破门槛取消等待，之后允许同档或其他档重新跨越；同时间多个跨越跳过；首次重新跨越为100¢则消费当日且不买。',
        '窗口按[时刻−60分钟,时刻)每分钟取历史点，最长陈旧300秒；为与旧回测一致，对全档面板检查，比生产只查目标档更严格。首次触发后的面板缺口若出现在决定前，则整日退出成对样本，不把未知当作无交易。',
        '现有数据不能重现卖一、买一、深度、买价上限、订单最小份额、FAK、网络/执行失败补查、进程重启及实际发现时间。未模拟这些因素。60秒轮询不是生产任务时序。开盘左截断仍存在，结果以归档初始信号为条件。',
        '历史显示价不是可成交价，未计费用滑点；全部为全样本描述性统计，无训练/样本外拆分，也没有参数搜索。','',
        '|城市|门槛¢|成对日|旧笔数/输单|等待笔数/输单|新增笔数/输单|旧累计代理USD|等待累计代理USD|差额USD|',
        '|---|---:|---:|---:|---:|---:|---:|---:|---:|']
    for g in citystats:lines.append(f"|{g['city']}|{g['threshold_cents']}|{g['paired_days']}|{g['old_trades']}/{g['old_losses']}|{g['new_trades']}/{g['new_losses']}|{g['added_trades']}/{g['added_losses']}|{g['old_total_proxy_usd']:.4f}|{g['new_total_proxy_usd']:.4f}|{g['delta_proxy_usd']:+.4f}|")
    lines+=['','累计和每笔均值完整列见city_comparison.csv；逐日差异见paired_daily.csv；新增输单见added_losses.csv。',
        '',f"归档日{len(allrows)}；成对日{len(paired)}；剔除{dict(exclusions)}。日期和城市IANA时区见city_comparison.csv。",
        '', '## 规范要求、当前实现、尚未完成',
        '规范要求实际停盘、唯一赢家、缺口显式剔除；当前已完成条件代理对比，未执行交易。尚未完成真实实盘重放、近期增量、天气观测解释。专项诊断不是标准10–17时checkpoint回测，未注册前端，不能称完整城市回测交付。',
        '复现：python3 scripts/compare_selected18_rolling_wait.py。仅验证新增状态机及对账，不重跑无关前端测试。']
    (OUT/'REPORT.md').write_text('\n'.join(lines)+'\n')
if __name__=='__main__':main()
