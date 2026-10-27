#!/usr/bin/env python3
"""Offline first-observed price-band replay for the 19 + 28 archived cities.

No network, database, forecast or local-clock checkpoint. Each band is an
independent descriptive sample, with at most one observation per city-day.
"""
from __future__ import annotations

import argparse
from collections import Counter, defaultdict
from concurrent.futures import ProcessPoolExecutor, as_completed
import csv
from datetime import datetime, timezone
from fractions import Fraction
import gzip
import hashlib
import json
import math
from pathlib import Path
import re
from zoneinfo import ZoneInfo

from download_polymarket_temperature_city_history import parse_time
from restore_weather_price_archives import metadata_error

ROOT = Path(__file__).resolve().parents[1]
WEATHER = ROOT/'output/weather'
DEFAULT_OUTPUT = WEATHER/'first_observed_price_bands_47_cities'
BANDS = ((.80,.85),(.85,.90),(.90,.95),(.95,1.00))
PARAMETERS = dict(algorithm_version=1, price_bands=BANDS, max_staleness_seconds=300,
                  time_filter=None, stop_basis='actual closedTime exclusive',
                  sampling='first observed complete fresh favourite panel per city-market-day per price band',
                  stake_usd=1)


def write_json(path, payload):
    path.parent.mkdir(parents=True,exist_ok=True)
    tmp=path.with_suffix(path.suffix+'.part')
    tmp.write_text(json.dumps(payload,ensure_ascii=False,indent=2)+'\n')
    tmp.replace(path)


def degree(title, default_unit=None):
    title=title.replace('–','-').replace('−','-')
    m=re.fullmatch(r'\s*(-?\d+(?:\.\d+)?)(?:\s*-\s*-?\d+(?:\.\d+)?)?\s*°([CF])(?:\s+or\s+(?:below|above|lower|higher))?\s*',title)
    if m:return float(m[1]),m[2]
    if default_unit in ('C','F'):
        bare=re.fullmatch(r'\s*(-?\d+(?:\.\d+)?)(?:\s*-\s*-?\d+(?:\.\d+)?)?\s+or\s+(?:below|above|lower|higher)\s*',title)
        if bare:return float(bare[1]),default_unit
    return None


def band_index(price):
    return next((i for i,(lo,hi) in enumerate(BANDS) if lo<=price<hi),None)


def replay_day(payload, city, day):
    """Replay quotes in timestamp order; final settlement is only an outcome."""
    history=payload['histories']
    audit=dict(city_id=city['id'],market_date=day,price_points=sum(map(len,history.values())),
               exclusion=payload.get('exclusion'),observed_bands=[],invalid_panel_timestamps_before_last_entry=0)
    if audit['exclusion']:return [],audit
    if payload.get('fidelity_minutes')!=1:raise ValueError('Expected minute-fidelity archive')
    meta=payload['metadata'];error=metadata_error(meta)
    if error:audit['exclusion']=error;return [],audit
    if any(m['market_date']!=day for m in meta):raise ValueError('Market date differs from archive filename')
    event=payload['event']
    start=parse_time(event.get('startDate') or event.get('creationDate'))
    close=parse_time(event.get('closedTime'))
    if start is None or close is None or close<=start:
        audit['exclusion']='invalid_actual_closed_time';return [],audit
    if any(parse_time(m['event_closed_utc'])!=close for m in meta):
        raise ValueError('Event and bucket actual close times differ')
    order={m['yes_token']:degree(m['bucket_title']) for m in meta}
    units={v[1] for v in order.values() if v is not None}
    if len(units)==1:
        unit=next(iter(units));inferred=[]
        for m in meta:
            if order[m['yes_token']] is None:
                value=degree(m['bucket_title'],unit)
                if value is not None:order[m['yes_token']]=value;inferred.append(m['bucket_title'])
        if inferred:audit['unit_inferred_from_same_event']=inferred
    if any(v is None for v in order.values()) or len({v[1] for v in order.values()})!=1:
        audit['exclusion']='temperature_bucket_order_unverifiable';return [],audit
    tokens=list(order);titles={m['yes_token']:m['bucket_title'] for m in meta}
    if set(history)!=set(tokens):raise ValueError('History token set differs from the complete market panel')
    winner=next(m for m in meta if m['is_winner']=='true')
    winner_token=winner['yes_token'];updates=defaultdict(list);invalid_points=0
    for token in tokens:
        for point in history[token]:
            try:
                t,p=point['t'],point['p']
                if isinstance(t,bool) or isinstance(p,bool) or not isinstance(t,(int,float)) or not isinstance(p,(int,float)) or not math.isfinite(t) or not math.isfinite(p) or t!=int(t) or not 0<=p<=1:raise ValueError('invalid point')
            except (KeyError,ValueError,TypeError):invalid_points+=1;continue
            if start<=t<close:updates[int(t)].append((token,float(p)))
    if invalid_points:
        audit.update(exclusion='invalid_price_points',invalid_points=invalid_points);return [],audit
    latest={};seen=set();rows=[];invalid=0;valid=0;first_valid=None
    for t,changes in sorted(updates.items()):
        for token,price in changes:latest[token]=(t,price)
        if len(latest)!=len(tokens) or any(t-point[0]>300 for point in latest.values()):
            invalid+=1;continue
        valid+=1
        if first_valid is None:first_valid=t
        # Equivalent tie-break to the established favourite rank, without
        # constructing/sorting an entire panel for every minute observation.
        token=min(tokens,key=lambda k:(-latest[k][1],order[k][0],titles[k],k))
        price=latest[token][1];band=band_index(price)
        if band is None or band in seen:continue
        won=token==winner_token;up=order[winner_token][0]>order[token][0]
        rows.append(dict(city_id=city['id'],city=city['name_cn'],timezone=city['timezone'],market_date=day,
                         band_index=band,band=f'{round(BANDS[band][0]*100)}–不足{round(BANDS[band][1]*100)}¢',
                         entry_local=datetime.fromtimestamp(t,timezone.utc).astimezone(ZoneInfo(city['timezone'])).isoformat(),
                         entry_price=price,entry_bucket=titles[token],winning_bucket=winner['bucket_title'],
                         final_winner_is_higher=up,failed=not won,stake_proxy_pnl_usd=1/price-1 if won else -1,
                         invalid_panel_timestamps_before_entry=invalid,initial_panel_delay_seconds=first_valid-start,
                         event_slug=event['slug']))
        seen.add(band)
        if len(seen)==4:break
    audit.update(observed_bands=sorted(seen),invalid_panel_timestamps_before_last_entry=invalid,
                 valid_panel_timestamps_scanned=valid,initial_panel_delay_seconds=first_valid-start if first_valid is not None else None)
    if not valid:audit['exclusion']='no_complete_fresh_panel'
    return rows,audit


def summarize(city, daily, audits):
    if len({(r['market_date'],r['band_index']) for r in daily})!=len(daily):raise ValueError('Duplicate city-day-band observation')
    grid=[]
    for i,(lo,hi) in enumerate(BANDS):
        rows=[r for r in daily if r['band_index']==i];n=len(rows)
        up=sum(r['final_winner_is_higher'] for r in rows);loss=sum(r['failed'] for r in rows)
        if up>loss:raise ValueError('Upward settlement must be a subset of final failures')
        pnl=math.fsum(r['stake_proxy_pnl_usd'] for r in rows)
        grid.append(dict(city_id=city['id'],city=city['name_cn'],timezone=city['timezone'],
                         price_band=f'{round(lo*100)}–不足{round(hi*100)}¢',valid_entries=n,
                         upward_settlement_count=up,upward_settlement_rate=up/n if n else None,
                         final_losses=loss,final_loss_rate=loss/n if n else None,
                         total_stake_proxy_pnl_usd=pnl,mean_stake_proxy_pnl_usd=pnl/n if n else None,
                         entries_with_prior_invalid_panel=sum(r['invalid_panel_timestamps_before_entry']>0 for r in rows),
                         archived_days=len(audits),metadata_or_panel_excluded_days=sum(bool(a['exclusion']) for a in audits),
                         no_observed_entry_days=len(audits)-n))
    dates=sorted(a['market_date'] for a in audits)
    return dict(city=city,market_date_range=dict(start=dates[0],end=dates[-1]),grid=grid,daily=daily,audit=audits)


def discover_sources(city_ids=None, sample_days=None):
    sources=[]
    for p in sorted((WEATHER/'consensus_95_10_19').rglob('summary.json')):
        if not (p.parent/'days').is_dir():continue
        s=json.loads(p.read_text());city=s['city']
        expected={e.name.removesuffix('.json.gz') for e in (p.parent/'days').glob('*.json.gz')}
        if len(expected)!=s['archived_market_days']:raise ValueError('Original archive day count mismatch')
        sources.append(dict(city=city,directory=p.parent,family='original_19',dates=sorted(expected),expected_hashes={}))
    validation=json.loads((WEATHER/'legacy_28_price_archive/ALL_28_CITIES.validation.json').read_text())
    if not validation['all_expected_files_present']:raise ValueError('Legacy restore has not passed full verification')
    for p in sorted((WEATHER/'legacy_28_price_archive').glob('*/source_manifest.json')):
        s=json.loads(p.read_text());daily=json.loads((p.parent/'summary.json').read_text())['daily_audit']
        sources.append(dict(city=s['city'],directory=p.parent,family='legacy_28',dates=s['dates'],
                            expected_hashes={r['date']:r['sha256'] for r in daily}))
    if len(sources)!=47 or len({s['city']['id'] for s in sources})!=47:raise ValueError('Expected exactly 47 distinct archived cities')
    if city_ids:
        missing=set(city_ids)-{s['city']['id'] for s in sources}
        if missing:raise ValueError(f'Unarchived city IDs: {sorted(missing)}')
        sources=[s for s in sources if s['city']['id'] in city_ids]
    for source in sources:
        actual={p.name.removesuffix('.json.gz') for p in (source['directory']/'days').glob('*.json.gz')}
        if actual!=set(source['dates']):raise ValueError('Missing or extra archive dates')
        if sample_days:source['dates']=sorted(source['dates'])[-sample_days:]
        files=[]
        for day in source['dates']:
            p=source['directory']/'days'/f'{day}.json.gz';digest=hashlib.sha256(p.read_bytes()).hexdigest()
            if source['expected_hashes'] and digest!=source['expected_hashes'].get(day):raise ValueError('Price archive SHA256 differs from download audit')
            files.append(dict(date=day,path=str(p),sha256=digest))
        source['files']=files
        source['fingerprint']=hashlib.sha256(json.dumps([(f['date'],f['sha256']) for f in files]).encode()).hexdigest()
        source['directory']=str(source['directory'])
    return sources


def compare_daily(actual, expected):
    key=lambda r:(r['market_date'],r['band_index'])
    left={key(r):r for r in actual};right={key(r):r for r in expected}
    if left.keys()!=right.keys():raise ValueError('First-observation regression differs')
    for k,row in left.items():
        for field in ('entry_local','entry_price','entry_bucket','winning_bucket','final_winner_is_higher','failed'):
            if row[field]!=right[k][field]:raise ValueError(f'Entry regression differs: {field}')
        if not math.isclose(row['stake_proxy_pnl_usd'],right[k]['stake_proxy_pnl_usd'],abs_tol=1e-10):raise ValueError('Payout regression differs')


def process_city(source, output, seed=None, force=False):
    cache=Path(output)/'cities'/f"{source['city']['id']}.json"
    # json roundtrip provides one canonical representation for tuple parameters.
    parameters=json.loads(json.dumps(PARAMETERS))
    result=None;mode='replayed'
    if cache.exists() and not force:
        old=json.loads(cache.read_text())
        if old.get('parameters')==parameters and old.get('source_fingerprint')==source['fingerprint']:
            result=old;mode='cache'
    if result is None and seed is not None:
        audit_by_day={a['market_date']:a for a in seed['audit']}
        if all(f['date'] in audit_by_day and audit_by_day[f['date']]['sha256']==f['sha256'] for f in source['files']):
            dates=set(source['dates']);daily=[r for r in seed['daily'] if r['market_date'] in dates]
            audits=[audit_by_day[f['date']] for f in source['files']]
            # Recompute one real day per city before reusing earlier full-sample
            # observations; every underlying archive hash was checked above.
            sample=next((r['market_date'] for r in daily),source['dates'][0])
            p=Path(source['directory'])/'days'/f'{sample}.json.gz'
            rows,_=replay_day(json.loads(gzip.decompress(p.read_bytes())),source['city'],sample)
            compare_daily(rows,[r for r in daily if r['market_date']==sample])
            result=summarize(source['city'],daily,audits);mode='verified_original_seed'
    if result is None:
        daily=[];audits=[]
        for f in source['files']:
            p=Path(f['path']);raw=p.read_bytes()
            if hashlib.sha256(raw).hexdigest()!=f['sha256']:raise ValueError('Archive changed during replay')
            rows,audit=replay_day(json.loads(gzip.decompress(raw)),source['city'],f['date'])
            audit.update(source=str(p.relative_to(ROOT)),sha256=f['sha256'])
            daily.extend(rows);audits.append(audit)
        result=summarize(source['city'],daily,audits)
    result.update(parameters=parameters,source_family=source['family'],source_fingerprint=source['fingerprint'])
    write_json(cache,result)
    print(f"CITY {source['city']['id']} {source['city']['name']} days={len(result['audit'])} observations={len(result['daily'])} mode={mode}",flush=True)
    return result


def write_csv(path, rows, fields):
    with path.open('w',newline='') as f:
        writer=csv.DictWriter(f,fieldnames=fields);writer.writeheader();writer.writerows(rows)


def write_outputs(results, output, partial):
    results.sort(key=lambda r:r['city']['id'])
    grid=[g for r in results for g in r['grid']];daily=[d for r in results for d in r['daily']]
    audit=[a for r in results for a in r['audit']]
    summary=dict(parameters=PARAMETERS,partial=partial,city_count=len(results),archived_city_days=len(audit),
                 price_points=sum(a['price_points'] for a in audit),observations=len(daily),
                 exclusion_counts=dict(Counter(a['exclusion'] for a in audit if a['exclusion'])),
                 method='First observed complete fresh favourite panel per city-market-day per disjoint actual-price band; no clock checkpoint.',
                 price_basis='Historical display-price proxy, not executable best bid/ask/depth/VWAP; no fees/slippage.',
                 upward_definition='Final winning temperature bucket is strictly higher than entry bucket; not a proven post-entry METAR temperature increase.',
                 gap_policy='Invalid/stale panels are excluded as entry candidates; first means first eligible observed panel, not verified real-world first touch. Missing observations are not no-trade or success.',
                 cities=results)
    write_json(output/'summary.json',summary)
    write_csv(output/'all_cities_price_bands.csv',grid,list(grid[0]))
    fields=['city_id','city','timezone','market_date','band_index','band','entry_local','entry_price','entry_bucket','winning_bucket','final_winner_is_higher','failed','stake_proxy_pnl_usd','invalid_panel_timestamps_before_entry','initial_panel_delay_seconds','event_slug']
    write_csv(output/'daily_first_observed.csv',daily,fields)
    # Independent CSV roundtrip verifies aggregate counts and actual $1 payouts.
    groups=defaultdict(list)
    with (output/'daily_first_observed.csv').open(newline='') as f:
        for row in csv.DictReader(f):
            price=float(row['entry_price']);idx=int(row['band_index'])
            if band_index(price)!=idx:raise ValueError('CSV band boundary mismatch')
            expected=-1 if row['failed']=='True' else 1/price-1
            if not math.isclose(float(row['stake_proxy_pnl_usd']),expected,abs_tol=1e-10):raise ValueError('CSV payout mismatch')
            groups[(int(row['city_id']),idx)].append(row)
    for result in results:
        for i,g in enumerate(result['grid']):
            rows=groups[(g['city_id'],i)]
            if len(rows)!=g['valid_entries'] or len({r['market_date'] for r in rows})!=len(rows):raise ValueError('CSV duplicate or signal count mismatch')
            if sum(r['final_winner_is_higher']=='True' for r in rows)!=g['upward_settlement_count'] or sum(r['failed']=='True' for r in rows)!=g['final_losses']:raise ValueError('CSV outcome counts mismatch')
            if not math.isclose(math.fsum(float(r['stake_proxy_pnl_usd']) for r in rows),g['total_stake_proxy_pnl_usd'],abs_tol=1e-8):raise ValueError('CSV cumulative payout mismatch')
    lines=[f"# {len(results)}城价格区间回测 向上率降序",'',
           '**范围**：'+('小范围试运行，不是全量交付。' if partial else '全部47个已有原始价格归档的城市。'),'',
           '规范口径：按用户指定，从市场开盘扫描至实际closedTime之前，不限定当地时点；每天每个区间只取热门档首次完整新鲜面板。80至不足85、85至不足90、90至不足95、95至不足100美分为互不重叠的实际入场价区间，100美分不入场。每个区间是独立描述性样本，不合并为同一策略。','',
           '完整面板各档价格最长陈旧300秒，请求价格粒度为1分钟。无效或过旧面板不产生入场，缺失不算成功或未交易。首次指归档中首次有效观测，无法证明缺口期间真实市场尚未触及；无效面板时间戳计数不是连续覆盖率。','',
           '向上结算翻档率指最终赢家温度档严格高于入场档，不是METAR证明入场后继续升温的概率。最终落败率包括向上或向下结算的失败。每次固定投入1 USD，代理收益=y/p−1，未扣费用/滑点，不代表可成交收益。','',
           f"当前结果覆盖{len(audit):,}个城市市场日、{summary['price_points']:,}个返回价格点、{len(daily):,}条首次观测。未拆分训练或样本外，未做参数预测验证。原19城与新增28城日期范围不同，排序是各自样本的描述，不能作为共同日期的城市风险比较。",'']
    for i in range(4):
        rows=sorted([r['grid'][i] for r in results],key=lambda g:(-Fraction(g['upward_settlement_count'],g['valid_entries']) if g['valid_entries'] else 1,g['city_id']))
        lines += [f"## {rows[0]['price_band']}",'','| 排名 | 城市 | 有效入场数 | 向上结算次数 | 向上率 | 最终落败次数 | 最终落败率 | 累计代理美元 | 每笔平均代理美元 |','|---:|---|---:|---:|---:|---:|---:|---:|---:|']
        for rank,g in enumerate(rows,1):
            if g['valid_entries']:
                lines.append(f"| {rank} | {g['city']} | {g['valid_entries']} | {g['upward_settlement_count']} | {g['upward_settlement_rate']:.2%} | {g['final_losses']} | {g['final_loss_rate']:.2%} | {g['total_stake_proxy_pnl_usd']:+.4f} | {g['mean_stake_proxy_pnl_usd']:+.4f} |")
            else:lines.append(f"| {rank} | {g['city']} | 0 | 0 | — | 0 | — | — | — |")
        lines.append('')
    lines+=['## 数据覆盖与缺口','','| 城市 | 最早市场日 | 最晚市场日 | IANA时区 | 归档日 | 排除日 |','|---|---|---|---|---:|---:|']
    for r in results:
        lines.append(f"| {r['city']['name_cn']} | {r['market_date_range']['start']} | {r['market_date_range']['end']} | {r['city']['timezone']} | {len(r['audit'])} | {sum(bool(a['exclusion']) for a in r['audit'])} |")
    lines+=['',f"逐日排除原因计数：`{json.dumps(summary['exclusion_counts'],ensure_ascii=False)}`。",'',
            '验证：原始归档日期集合及SHA256核对、城市日与区间唯一性、逐笔1美元结算、CSV独立重算所有组的信号/失败/向上次数与累计收益。原19城缓存复用前逐文件核对源指纹，并逐城重新回放一个真实市场日核对首笔结果。','',
            '尚未完成：没有NWP或METAR生产条件回测，没有可成交盘口收益验证，没有统一扩展各城最新日期。此次仅生成离线研究报告，未修改标准60至85美分前端注册、未部署；不作为前端端到端城市回测交付。','',
            '[完整数值CSV](all_cities_price_bands.csv) · [逐日记录](daily_first_observed.csv) · [完整摘要JSON](summary.json)','']
    (output/'REPORT.md').write_text('\n'.join(lines))
    return summary


def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--output',type=Path,default=DEFAULT_OUTPUT)
    ap.add_argument('--workers',type=int,default=3)
    ap.add_argument('--city-id',type=int,action='append')
    ap.add_argument('--sample-days',type=int,help='Explicit partial pilot; latest N archived days per city')
    ap.add_argument('--force',action='store_true',help='Bypass result caches')
    ap.add_argument('--no-seed',action='store_true',help='Recompute original 19 cities rather than reuse verified daily observations')
    args=ap.parse_args()
    if args.workers<1 or (args.sample_days is not None and args.sample_days<1):ap.error('Invalid workers or sample-days')
    args.output.mkdir(parents=True,exist_ok=True)
    sources=discover_sources(args.city_id,args.sample_days)
    seeds={}
    if not args.no_seed:
        old=json.loads((WEATHER/'first_observed_price_bands_80_100/summary.json').read_text())
        if old['max_staleness_seconds']!=300 or old['price_bands']!=['[.80,.85)','[.85,.90)','[.90,.95)','[.95,1.00)']:raise ValueError('Original seed uses different price/staleness rules')
        seeds={r['city']['id']:r for r in old['cities']}
    print(f"START {len(sources)} cities, {sum(len(s['dates']) for s in sources)} market days; fully offline",flush=True)
    results=[]
    with ProcessPoolExecutor(max_workers=args.workers) as pool:
        pending=[pool.submit(process_city,s,args.output,seeds.get(s['city']['id']),args.force) for s in sources]
        for future in as_completed(pending):results.append(future.result())
    summary=write_outputs(results,args.output,bool(args.city_id or args.sample_days))
    print('DONE '+json.dumps({k:summary[k] for k in ('city_count','archived_city_days','price_points','observations','partial','exclusion_counts')},ensure_ascii=False),flush=True)


if __name__=='__main__':main()
