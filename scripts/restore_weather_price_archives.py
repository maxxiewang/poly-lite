#!/usr/bin/env python3
"""Restore missing minute display prices for the 28 legacy-study cities.

Public historical APIs only. Frozen local market CSVs supply YES tokens,
settlement and actual closedTime. Daily gzip files retain original API replies,
support integrity-checked resume and are independently reopened for audit.
"""
from __future__ import annotations

import argparse
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor, as_completed
import csv
from datetime import date, datetime, timezone
import gzip
import hashlib
import json
import math
from pathlib import Path
import re
import sys
from urllib.parse import urlencode

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT/'scripts'))
from export_polymarket_temperature_reversals import ApiClient, CLOB_BATCH_HISTORY_API
from download_polymarket_temperature_city_history import parse_time
from audit_polymarket_weather_95 import prepare, coverage_intervals

OUTPUT = ROOT/'output/weather/legacy_28_price_archive'
SCHEMA = 1
TARGET_CITY_IDS = {1,2,5,6,7,10,11,12,13,14,15,18,20,21,23,28,31,32,34,35,38,39,40,42,43,44,45,48}


def write_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix+'.part')
    tmp.write_text(json.dumps(value, ensure_ascii=False, indent=2)+'\n')
    tmp.replace(path)


def catalogue():
    source = (ROOT/'next/app/weather/cities.ts').read_text()
    cities = {int(i):dict(id=int(i), name_cn=cn, name=en, timezone=z)
              for i,cn,en,z in re.findall(r"\{ id: (\d+), nameCn: '([^']+)', nameEn: '([^']+)'[^\n]*?timezone: '([^']+)'", source)}
    standard = re.findall(r"^  (\d+): '([^']+)'", (ROOT/'next/app/weather/backtest-studies.ts').read_text(), re.M)
    result = []
    for raw_id, filename in standard:
        ident = int(raw_id)
        if ident not in TARGET_CITY_IDS:
            continue
        slug = filename.split('_5m_')[0].removeprefix('polymarket_')
        base = ROOT/'output/weather'
        markets = base/f'polymarket_{slug}_temperature_markets_closed_time_full.csv'
        manifest = base/f'polymarket_{slug}_temperature_history_closed_time_full.manifest.json'
        result.append(dict(city=cities[ident], slug=slug, markets=markets, manifest=manifest))
    assert len(result) == 28
    return result


def metadata_error(meta):
    if not meta:
        return 'missing_local_market_metadata'
    starts = {parse_time(m.get('event_start_utc')) for m in meta}
    closes = {parse_time(m.get('event_closed_utc')) for m in meta}
    if len(starts) != 1 or len(closes) != 1 or None in starts or None in closes or next(iter(closes)) <= next(iter(starts)):
        return 'invalid_actual_closed_time'
    tokens = [m.get('yes_token') for m in meta]
    if not all(tokens) or len(set(tokens)) != len(tokens):
        return 'invalid_or_duplicate_yes_tokens'
    try:
        if any(not math.isfinite(float(m['final_yes_price'])) or not 0 <= float(m['final_yes_price']) <= 1 for m in meta):
            return 'invalid_settlement_values'
        winners = [m for m in meta if m.get('is_winner') == 'true']
        if len(winners) != 1 or float(winners[0]['final_yes_price']) < .99 or any(float(m['final_yes_price']) > .01 for m in meta if m is not winners[0]):
            return 'no_unique_final_winner'
    except (ValueError, TypeError, KeyError):
        return 'invalid_settlement_values'
    if len({(m['market_date'],m['event_slug']) for m in meta}) != 1:
        return 'inconsistent_market_metadata'
    return None


def fetch_histories(client, meta):
    """Keep every raw reply; normalize only for the replay index."""
    tokens = [m['yes_token'] for m in meta]
    start, stop = parse_time(meta[0]['event_start_utc']), parse_time(meta[0]['event_closed_utc'])
    history = {t:[] for t in tokens}
    responses = []
    left = start
    while left < stop:
        right = min(stop, left + 5*86400)
        for offset in range(0,len(tokens),20):
            batch = tokens[offset:offset+20]
            request = dict(markets=batch,start_ts=left,end_ts=right,fidelity=1)
            raw = client.json(CLOB_BATCH_HISTORY_API, body=request)
            if not isinstance(raw,dict) or not isinstance(raw.get('history'),dict):
                raise ValueError('Invalid batch history response shape')
            responses.append(dict(endpoint=CLOB_BATCH_HISTORY_API,request=request,response=raw))
            for token in batch:
                points = raw['history'].get(token,[])
                if not isinstance(points,list):
                    raise ValueError('History token is not a list')
                history[token].extend(points)
        left = right+1
    # An independent public endpoint checks empty/omitted batch histories once.
    for token in tokens:
        if history[token]:
            continue
        left = start
        while left < stop:
            right = min(stop,left+5*86400)
            params = dict(market=token,startTs=left,endTs=right,fidelity=1)
            endpoint = 'https://clob.polymarket.com/prices-history?'+urlencode(params)
            raw = client.json(endpoint)
            if not isinstance(raw,dict) or not isinstance(raw.get('history'),list):
                raise ValueError('Invalid single-token history response shape')
            responses.append(dict(endpoint='https://clob.polymarket.com/prices-history',request=params,response=raw))
            history[token].extend(raw['history'])
            left = right+1
    return history,responses


def verify_payload(p):
    if p.get('version') != SCHEMA or p.get('fidelity_minutes') != 1:
        raise ValueError('Incompatible archive schema')
    meta, history = p['metadata'],p['histories']
    if p['exclusion']:
        if meta or history:
            raise ValueError('Excluded day must not masquerade as a usable panel')
        return dict(status='metadata_excluded',exclusion=p['exclusion'],price_points=0,tokens=0,empty_tokens=[],invalid_points=0)
    if metadata_error(meta):
        raise ValueError('Invalid archived metadata')
    tokens = [m['yes_token'] for m in meta]
    if set(tokens) != set(history):
        raise ValueError('Token-set mismatch')
    invalid,duplicates,unordered,outside = 0,0,0,0
    start,stop=parse_time(meta[0]['event_start_utc']),parse_time(meta[0]['event_closed_utc'])
    clean={}
    for token,points in history.items():
        seen=set();last=None;clean[token]=[]
        for point in points:
            try:
                t,price=point['t'],point['p']
                if isinstance(t,bool) or isinstance(price,bool) or not isinstance(t,(int,float)) or not isinstance(price,(int,float)) or not math.isfinite(t) or not math.isfinite(price) or t != int(t) or not 0<=price<=1:
                    raise ValueError('invalid point')
            except (KeyError,TypeError,ValueError):
                invalid+=1
                continue
            if last is not None and t<last:unordered+=1
            if t in seen:duplicates+=1
            last=t;seen.add(t)
            if not start<=t<=stop:outside+=1
            clean[token].append(dict(t=int(t),p=float(price)))
    n=sum(map(len,history.values()))
    empty=[t for t in tokens if not history[t]]
    # Fresh-panel coverage uses the same 300-second bound as replay, without
    # treating missing periods as no trades or interpolating prices.
    cov=coverage_intervals(clean,tokens,300)
    endpoints=defaultdict(int)
    for token in tokens:
        for a,b in cov[token][1]:
            a,b=max(a,start),min(b+1,stop)
            if a<b:endpoints[a]+=1;endpoints[b]-=1
    active=0;previous=None;covered=0;first_full=None;last_full=None
    for t,delta in sorted(endpoints.items()):
        if previous is not None and active==len(tokens):
            covered+=t-previous
            first_full=previous if first_full is None else first_full
            last_full=t
        active+=delta;previous=t
    return dict(status='verified_with_data_gaps' if empty or invalid or covered < stop-start else 'verified',
                price_points=n,tokens=len(tokens),empty_tokens=empty,invalid_points=invalid,
                duplicate_timestamps=duplicates,unordered_timestamps=unordered,outside_requested_window_points=outside,
                fresh_panel_coverage_seconds=covered,event_window_seconds=stop-start,
                fresh_panel_coverage_fraction=covered/(stop-start),first_full_panel_utc=datetime.fromtimestamp(first_full,timezone.utc).isoformat() if first_full is not None else None,
                last_full_panel_utc=datetime.fromtimestamp(last_full,timezone.utc).isoformat() if last_full is not None else None)


def refresh_missing(client, city, market_day):
    day=date.fromisoformat(market_day)
    root=f"highest-temperature-in-{city['name'].lower().replace(' ','-')}-on-{day.strftime('%B').lower()}-{day.day}"
    replies=[];last_exclusion=None
    for slug in (root+f'-{day.year}',root,'arch-'+root+f'-{day.year}','arch-'+root):
        raw=client.json('https://gamma-api.polymarket.com/events?'+urlencode(dict(slug=slug)))
        replies.append(dict(slug=slug,response=raw))
        if not isinstance(raw,list):raise ValueError('Invalid Gamma response')
        for event in raw:
            # Slug day alone omits the year on old events. Compare the market
            # date parsed by the repo helper, and never use a different year.
            from generate_polymarket_weather_city_starts import market_date_from_slug
            if market_date_from_slug(event) != day:
                continue
            meta,exclusion=prepare(event,city['name'])
            if meta and not exclusion:
                return meta,event,replies,None
            last_exclusion=exclusion
            replies[-1]['validation_exclusion']=exclusion
    return [],None,replies,last_exclusion


def restore_one(client, job, *, retry_excluded=False):
    city,day,meta,out,source=job
    path=out/'days'/f'{day}.json.gz'
    if path.exists():
        try:
            raw=path.read_bytes();p=json.loads(gzip.decompress(raw))
            if p['source']==source and p['market_date']==day:
                audit=verify_payload(p)
                if not audit.get('invalid_points') and not (retry_excluded and p['exclusion']):
                    return dict(date=day,sha256=hashlib.sha256(raw).hexdigest(),gzip_bytes=len(raw),reused=True,**audit)
        except (OSError,EOFError,ValueError,KeyError,TypeError):pass
    exclusion=metadata_error(meta)
    event=dict(slug=meta[0]['event_slug'],startDate=meta[0]['event_start_utc'],closedTime=meta[0]['event_closed_utc']) if meta else dict(slug=f"highest-temperature-in-{city['name'].lower().replace(' ','-')}-on-{date.fromisoformat(day).strftime('%B').lower()}-{int(day[-2:])}-{day[:4]}")
    refresh=[]
    if exclusion:
        recovered,recovered_event,refresh,refresh_exclusion=refresh_missing(client,city,day)
        if recovered:
            meta,event,exclusion=recovered,recovered_event,None
        elif refresh_exclusion:
            exclusion=refresh_exclusion
    history,replies=fetch_histories(client,meta) if not exclusion else ({},[])
    p=dict(version=SCHEMA,city=city,market_date=day,fetched_at=datetime.now(timezone.utc).isoformat(),
           fidelity_minutes=1,event=event,metadata=meta if not exclusion else [],exclusion=exclusion,
           histories=history,source=source,raw_price_api_responses=replies,metadata_refresh_responses=refresh)
    path.parent.mkdir(parents=True,exist_ok=True)
    tmp=path.with_suffix(path.suffix+'.part')
    # Encode once: streaming millions of tiny JSON writes into gzip wastes
    # substantial CPU and needlessly slows a full-history restore.
    tmp.write_bytes(gzip.compress(json.dumps(p,ensure_ascii=False,separators=(',',':')).encode('utf-8'),compresslevel=6,mtime=0))
    # Reopen actual on-disk compressed data before promoting the archive.
    raw=tmp.read_bytes();saved=json.loads(gzip.decompress(raw))
    audit=verify_payload(saved)
    tmp.replace(path)
    return dict(date=day,sha256=hashlib.sha256(raw).hexdigest(),gzip_bytes=len(raw),reused=False,**audit)


def build_jobs(item, output):
    city,slug=item['city'],item['slug'];out=output/slug
    manifest=json.loads(item['manifest'].read_text())
    groups=defaultdict(list)
    with item['markets'].open(newline='') as f:
        for row in csv.DictReader(f):groups[row['market_date']].append(row)
    dates=sorted(set(groups)|set(manifest['events_with_missing_or_invalid_history']))
    if len(dates)!=manifest['events_found']:raise ValueError('Discovery dates not reconciled to local metadata')
    source=dict(markets_csv=str(item['markets'].relative_to(ROOT)),markets_sha256=hashlib.sha256(item['markets'].read_bytes()).hexdigest(),
                manifest=str(item['manifest'].relative_to(ROOT)),manifest_sha256=hashlib.sha256(item['manifest'].read_bytes()).hexdigest())
    write_json(out/'source_manifest.json',dict(city=city,requested_market_date_range=manifest['requested_market_date_range'],events_found=len(dates),source=source,dates=dates))
    return [(city,day,groups[day],out,source) for day in dates],manifest


def city_summary(item, audits, errors, manifest, out):
    audits=sorted(audits,key=lambda a:a['date']);errors=sorted(errors,key=lambda a:a['date'])
    total=manifest['events_found']
    return dict(city=item['city'],requested_market_date_range=manifest['requested_market_date_range'],expected_market_days=total,
                archived_market_days=len(audits),all_expected_files_present=len(audits)==total and not errors,
                price_points=sum(a['price_points'] for a in audits),gzip_bytes=sum(a['gzip_bytes'] for a in audits),
                status_counts=dict(Counter(a['status'] for a in audits)),empty_token_days=sum(bool(a['empty_tokens']) for a in audits),
                no_complete_fresh_panel_days=sum(a['status']!='metadata_excluded' and not a.get('fresh_panel_coverage_seconds') for a in audits),
                metadata_excluded_days=sum(a['status']=='metadata_excluded' for a in audits),
                invalid_point_days=sum(bool(a['invalid_points']) for a in audits),fresh_panel_max_staleness_seconds=300,
                fidelity_minutes=1,stop_basis='actual event.closedTime',price_basis='Historical display-price proxy, not executable bid/ask/depth/VWAP.',
                errors=errors,daily_audit=audits,archive_directory=str(out/item['slug']))


def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--output',type=Path,default=OUTPUT)
    ap.add_argument('--workers',type=int,default=8)
    ap.add_argument('--request-delay',type=float,default=.08)
    ap.add_argument('--offline-verify',action='store_true')
    args=ap.parse_args()
    if args.workers<1 or args.request_delay<0:ap.error('Invalid concurrency or delay')
    args.output.mkdir(parents=True,exist_ok=True)
    (args.output/'.gitignore').write_text('*/days/\n*.log\n*.part\n')
    items=catalogue();audits=defaultdict(list);errors=defaultdict(list);manifests={};jobs=[];expected_hashes={}
    for item in items:
        if args.offline_verify:
            prior=json.loads((args.output/item['slug']/'summary.json').read_text())
            expected_hashes.update({(item['city']['id'],a['date']):a['sha256'] for a in prior['daily_audit']})
        batch,manifest=build_jobs(item,args.output);manifests[item['city']['id']]=manifest;jobs.extend(batch)
    client=ApiClient(request_delay=args.request_delay,attempts=6)
    print(f"START {len(items)} cities, {len(jobs)} market days; {'offline verify' if args.offline_verify else 'public API restore'}",flush=True)
    def worker(job):
        if args.offline_verify:
            city,day,_,out,source=job;path=out/'days'/f'{day}.json.gz';raw=path.read_bytes()
            if hashlib.sha256(raw).hexdigest()!=expected_hashes.get((city['id'],day)):
                raise ValueError('Archive SHA256 differs from completed download audit')
            p=json.loads(gzip.decompress(raw))
            if p['source']!=source or p['market_date']!=day:raise ValueError('Wrong archive provenance/date')
            return dict(date=day,sha256=hashlib.sha256(raw).hexdigest(),gzip_bytes=len(raw),reused=True,**verify_payload(p))
        return restore_one(client,job)
    with ThreadPoolExecutor(max_workers=args.workers) as pool:
        pending={pool.submit(worker,job):job for job in jobs}
        for count,future in enumerate(as_completed(pending),1):
            job=pending[future];ident=job[0]['id']
            try:audits[ident].append(future.result())
            except Exception as exc:errors[ident].append(dict(date=job[1],error=str(exc)));print(f"ERROR {job[0]['name']} {job[1]} {type(exc).__name__}",flush=True)
            if count%100==0 or count==len(jobs):
                write_json(args.output/'progress.json',dict(completed=count,total=len(jobs),errors=sum(map(len,errors.values())),requests=client.requests,retries=client.retries))
                print(f"PROGRESS {count}/{len(jobs)}; errors={sum(map(len,errors.values()))}; requests={client.requests}; retries={client.retries}",flush=True)
            if len(audits[ident])+len(errors[ident])==manifests[ident]['events_found']:
                item=next(x for x in items if x['city']['id']==ident)
                summary=city_summary(item,audits[ident],errors[ident],manifests[ident],args.output)
                write_json(args.output/item['slug']/'summary.json',summary)
                print(f"CITY {item['city']['name']} files={summary['archived_market_days']}/{summary['expected_market_days']} points={summary['price_points']} excluded={summary['metadata_excluded_days']}",flush=True)
    reports=[city_summary(item,audits[item['city']['id']],errors[item['city']['id']],manifests[item['city']['id']],args.output) for item in items]
    result=dict(generated_at_utc=datetime.now(timezone.utc).isoformat(),city_count=len(reports),
                expected_market_days=sum(r['expected_market_days'] for r in reports),archived_market_days=sum(r['archived_market_days'] for r in reports),
                price_points=sum(r['price_points'] for r in reports),gzip_bytes=sum(r['gzip_bytes'] for r in reports),
                all_expected_files_present=all(r['all_expected_files_present'] for r in reports),
                offline_verify=args.offline_verify,requests=client.requests,retries=client.retries,
                cities=[{k:v for k,v in r.items() if k!='daily_audit'} for r in reports])
    write_json(args.output/'ALL_28_CITIES.validation.json' if args.offline_verify else args.output/'ALL_28_CITIES.summary.json',result)
    lines=['# 28城旧归档分钟显示价补齐与验证','','规范要求：保留公开历史接口返回数据；实际closedTime截止；唯一赢家校验；面板缺口显式记录；不以显示价代替可成交盘口。','','当前实现：复用旧清单日期与温度档位YES token，逐日gzip保存原始API回复及价格索引，原子写入后重新解压验证，保留SHA256，支持完整性检查后断点续传。缺少元数据的日期尝试公开Gamma接口恢复，无法恢复则单独归档为排除日。','','| 城市 | 请求起日 | 请求止日 | 归档日/预期日 | 价格点 | 压缩MB | 元数据排除日 | 含空token日 | 无完整新鲜面板日 | 请求失败日 |','|---|---|---|---:|---:|---:|---:|---:|---:|---:|']
    for r in reports:
        lines.append(f"| {r['city']['name_cn']} | {r['requested_market_date_range']['start']} | {r['requested_market_date_range']['end']} | {r['archived_market_days']}/{r['expected_market_days']} | {r['price_points']:,} | {r['gzip_bytes']/1e6:.2f} | {r['metadata_excluded_days']} | {r['empty_token_days']} | {r['no_complete_fresh_panel_days']} | {len(r['errors'])} |")
    lines+=['',f"合计{result['archived_market_days']:,}/{result['expected_market_days']:,}个城市市场日，{result['price_points']:,}个价格点，gzip合计{result['gzip_bytes']/1e6:.2f} MB。",'',
            '尚未完成：本次只补齐旧清单价格数据，没有将日期延伸至2026年10月20日或今天；未覆盖巴黎、济南、郑州、纽约；未重新运行价格区间回测或更新前端。原19城归档未改动。', '',
            '完整保存接口返回内容不代表每分钟都有有效价格。各城summary.json的daily_audit包含空token、非法价格点、重复/乱序时间戳、完整新鲜面板覆盖秒数及日期排除原因。300秒陈旧阈值仅用于审计，不插值补缺。显示价p不是历史best bid/ask、深度或VWAP。', '',
            '复现下载：`python3 scripts/restore_weather_price_archives.py`；仅离线验证：`python3 scripts/restore_weather_price_archives.py --offline-verify`。下载错误修复后可安全重跑，已验证归档不重复请求。']
    (args.output/'REPORT.md').write_text('\n'.join(lines)+'\n')
    print(json.dumps({k:v for k,v in result.items() if k!='cities'},ensure_ascii=False),flush=True)
    return 0 if result['all_expected_files_present'] and not any(r['invalid_point_days'] for r in reports) else 1


if __name__=='__main__':raise SystemExit(main())
