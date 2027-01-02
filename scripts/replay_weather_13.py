"""Frozen shortlist. Optional supplemental public 5m download. Default offline."""
from concurrent.futures import ThreadPoolExecutor, ProcessPoolExecutor
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo
import math
import sys
from extend_weather_13 import BASE, OUT, ROOT, load, store, read, write_table, sha, prices, metadata_error, parse_time
from seven_profit import day_replay, metrics

DEST = OUT/'replay'


def extra_path(r):
    return DEST/'five_minute'/r['city_id']/(r['market_date']+'.json.gz')


def download(r):
    path = extra_path(r)
    if path.exists():
        return
    m = load(ROOT/r['raw_path'])['metadata']
    start,close = parse_time(m[0]['event_start_utc']),parse_time(m[0]['event_closed_utc'])
    store(path,{x['yes_token']:prices(x['yes_token'],start,close,300) for x in m})


def fetch():
    with ThreadPoolExecutor(16) as pool:
        list(pool.map(download,[r for r in read(OUT/'merged.csv') if r['status']=='minute' and not r['points_300']]))


if __name__=='__main__' and '--fetch' in sys.argv:
    fetch()


def five_panel(r):
    legacy = r['origin']=='legacy'
    if r['status']=='pending':
        return dict(status='pending')
    if not legacy and r['finest_seconds'] not in ('60','300'):
        return dict(status='coarse_or_missing')
    path = ROOT/(r['source'] if legacy else r['raw_path'])
    assert sha(path)==r['sha256' if legacy else 'raw_sha256']
    p = load(path)
    ms = p['metadata']
    err = metadata_error(ms) or p.get('exclusion')
    if err:
        return dict(status=err)
    assert all(m['market_date']==r['market_date'] for m in ms)
    start = parse_time(ms[0]['event_start_utc'])
    close = parse_time(ms[0]['event_closed_utc'])
    if legacy:
        data = p['histories']
        assert p['fidelity_minutes']==1
    else:
        data = p['prices'].get('300') or load(extra_path(r))
    assert set(data)=={m['yes_token'] for m in ms}
    histories = []
    for m in ms:
        points = data[m['yes_token']]
        if legacy:
            # Last recorded point within each 5m bucket; no carry across buckets.
            h = {int(x['t'])//300*300+299:x['p'] for x in sorted(points,key=lambda x:x['t'])
                 if start<=x['t']<close}
        else:
            h = {x['timestamp']+299:x['price'] for x in points if x['resolution_seconds']==300}
        assert all(t%300==299 and 0<=p<=1 for t,p in h.items())
        histories.append(h)
    return ms,histories,start,close


def five(r,zone,w,q):
    panel = five_panel(r)
    if isinstance(panel,dict):
        return panel
    return decide(r['market_date'],zone,w,q,*panel)


def decide(day,zone,w,q,ms,histories,start,close):
    midnight = datetime.fromisoformat(day).replace(tzinfo=zone)
    begin = max(int(midnight.timestamp()),start)//300*300+299
    end = min(close,int((midnight+timedelta(days=1)).timestamp()))
    if begin>=end:
        return dict(status='outside_day')
    n = w//5
    assert w%5==0
    for t in range(begin,end,300):
        if not all(t in h for h in histories):
            return dict(status='panel_gap')
        quotes = [h[t] for h in histories]
        p = max(quotes)
        if not q/100<=p<=.95 or quotes.count(p)!=1:
            continue
        i = quotes.index(p)
        prev = range(t-300*n,t,300)
        if t-300*n<start or not all(u in h for h in histories for u in prev):
            return dict(status='history_gap')
        if min(histories[i][u] for u in prev)>=.65:
            win = int(ms[i]['is_winner']=='true')
            return dict(status='buy',entry_local=datetime.fromtimestamp(t,zone).isoformat(),
                        bucket=ms[i]['bucket_title'],price=p,win=win,proxy_usd=win/p-1)
    return dict(status='no_signal')


def replay(task):
    c,rows = task
    zone = ZoneInfo(c['timezone'])
    w,q = int(c['minutes']),int(c['entry_c'])
    results = []
    for r in rows:
        info = dict(city=c['city'],date=r['market_date'],origin=r['origin'],minutes=w,entry_c=q)
        if r['source']:
            err,first,buys = day_replay(r,zone,(w,),(65,),q)
            k = first[0]
            status = 'excluded' if k==-1 else 'no_signal' if k==-2 else 'buy'
            if r['origin']=='legacy':
                assert status==r['previous_status']
            results.append(dict(**info,step=60,status=status,reason=err,**buys.get(k,{})))
        else:
            results.append(dict(**info,step=60,status='pending' if r['status']=='pending' else 'coarse_or_missing'))
        results.append(dict(**info,step=300,**five(r,zone,w,q)))
    return results


def main():
    records = read(OUT/'merged.csv')
    configs = [c for c in read(BASE/'rank.csv') if c['city_id'] in {r['city_id'] for r in records}]
    assert len(configs)==13
    tasks = [(c,[r for r in records if r['city_id']==c['city_id']]) for c in configs]
    DEST.mkdir(parents=True,exist_ok=True)
    with ProcessPoolExecutor(6) as pool:
        results = [r for group in pool.map(replay,tasks) for r in group]
    write_table(DEST/'daily.csv',results)


def summarize():
    rows = read(DEST/'daily.csv')
    assert len(rows)==len({(r['city'],r['date'],r['step']) for r in rows})==8476
    known = ('buy','no_signal')
    paired = {(r['city'],r['date']) for r in rows if r['step']=='60' and r['status'] in known} & {
        (r['city'],r['date']) for r in rows if r['step']=='300' and r['status'] in known}
    original = {(r['city'],r['date']):r for r in read(BASE/'daily.csv')}
    for r in rows:
        if r['step']=='60' and r['origin']=='legacy' and r['status']=='buy':
            old = original[r['city'],r['date']]
            assert all(old[k]==r[k] for k in ('price','entry_local','bucket','proxy_usd','win'))
    summary = []
    for origin in ('increment','legacy','combined'):
        for step in ('300','60'):
            for common in (False,True):
                if common and origin=='combined':
                    continue
                scope = [r for r in rows if r['step']==step and (origin=='combined' or r['origin']==origin)
                         and (not common or (r['city'],r['date']) in paired)]
                table = []
                for city in list(dict.fromkeys(r['city'] for r in scope))+['合计']:
                    sub = [r for r in scope if city=='合计' or r['city']==city]
                    observable = [r for r in sub if r['status'] in known]
                    hits = [r for r in observable if r['status']=='buy']
                    m = metrics([float(r['proxy_usd']) for r in hits])
                    if city=='合计':
                        m.pop('drawdown_usd')
                        m.pop('loss_streak')
                    table.append(dict(origin=origin,seconds=step,paired=int(common),city=city,
                        days=len(observable),unknown=len(sub)-len(observable),
                        first=min((r['date'] for r in observable),default=''),
                        last=max((r['date'] for r in observable),default=''),
                        entry_pct=100*len(hits)/len(observable) if observable else None,
                        win_pct=100*(1-m['losses']/len(hits)) if hits else None,**m))
                summary.extend(sorted(table[:-1],key=lambda x:-x['total_usd'])+table[-1:])
    write_table(DEST/'summary.csv',summary)
    write_table(DEST/'losses.csv',[r for r in rows if r['origin']=='increment' and r['step']=='300' and r['win']=='0'])


if __name__=='__main__' and '--fetch' not in sys.argv:
    if '--summary' not in sys.argv:
        main()
    summarize()


def report():
    rows = read(DEST/'summary.csv')
    params = {c['city']:c for c in read(BASE/'rank.csv')}
    lines = ['# 13 城扫尾盘复算至 2027 年 1 月 1 日','',
        '沿用原 13 城配置，不重新选参。下表按每笔名义 1 USD 的累计显示价代理收益排序。出手率分母为可判断城市日。各表有重叠，不能相加。','',
        '新增 1,173 个城市日，807 个有 5 分钟数据，196 个在决策前出现面板缺口，剩 611 个可判定。360 个仅有 30 分钟或 3 小时数据。洛杉矶、休斯顿、旧金山、达拉斯、巴拿马城、芝加哥的 1 月 1 日事件在归档时仍未关闭。新增可用的 5 分钟日期为 2026-11-01 至 2027-01-01，12 月 17、18、20–24 日全部城市均有缺口。','',
        '[逐城日期与时区](../coverage.csv) · [全部汇总](summary.csv) · [逐日明细及排除原因](daily.csv) · [新增 5 分钟输单](losses.csv)','']
    for scope,step,title in [('increment','300','新增 5 分钟'),('combined','300','新旧合计 5 分钟'),
                              ('legacy','300','旧归档 5 分钟'),('combined','60','新旧合计 1 分钟'),
                              ('increment','60','新增 1 分钟'),('legacy','60','原 1 分钟')]:
        lines.extend(['## '+title,'','|城市|回看分钟|入场下限¢|可判断日|入场|出手率|输单|胜率|累计 USD|每笔 USD|',
                      '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|'])
        for r in rows:
            if (r['origin'],r['seconds'],r['paired'])!=(scope,step,'0'):
                continue
            cfg=params.get(r['city'],{})
            def fmt(key,pattern):
                return format(float(r[key]),pattern) if r[key] else '—'
            lines.append(f"|{r['city']}|{cfg.get('minutes','')}|{cfg.get('entry_c','')}|{r['days']}|{r['trades']}|{fmt('entry_pct','.2f')}%|{r['losses']}|{fmt('win_pct','.2f')}%|{fmt('total_usd','+.4f')}|{fmt('mean_usd','+.4f')}|".replace('—%','—'))
        lines.append('')
    lines+=['## 统计方法和限制','',
        '归档覆盖 2025-01-22 至 2027-01-01，各城起点不同。目标日按城市自身 IANA 时区，从当地零点或开盘开始，至实际 closedTime 与次日零点中较早者前。当前唯一热门档在该城下限至 95¢ 内（含两端），同档前序观察期始终满足采样价 ≥65¢，首次合格记录，每城日最多一次。允许回看前一天。持有至唯一赢家结算，代理 USD 为 y/p−1，未包含实际卖一、深度、滑点及费用。','',
        '5 分钟表在每个桶末秒读取，旧数据取桶内最后的分钟价格，新数据用官方 300 秒桶。全档必须在本桶有价，缺桶不跨桶沿用。当前桶不计入回看。不同来源的桶内算法可能不同，不能排除桶内短暂跌破。分钟表按旧规则逐分钟检查，前序同时检查原始点，最近价最多陈旧 300 秒。新增分钟样本 82 日中 33 日有缺口。','',
        '旧归档中两种粒度均能判断的 1,774 个城市日，分钟累计 +126.7326 USD，5 分钟累计 +110.6738 USD。新增两者均可判断的 49 日，分别 +1.6732 和 +1.6755 USD。summary.csv 中 paired=1 表示同日对照。结果限于已观测历史。','',
        '补取 5 分钟行情可用 python3 scripts/replay_weather_13.py --fetch。离线复算用 python3 scripts/replay_weather_13.py。研究未调整线上策略或前端。']
    (DEST/'REPORT.md').write_text('\n'.join(lines)+'\n')


if __name__=='__main__' and '--fetch' not in sys.argv:
    report()
