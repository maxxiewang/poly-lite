#!/usr/bin/env python3
"""Independently replay every source day using a global update/query-time sweep."""
import argparse
import csv
import gzip
import hashlib
import json
import math
from collections import Counter
from concurrent.futures import ProcessPoolExecutor,as_completed
from datetime import datetime,timezone
from itertools import groupby
from pathlib import Path
from zoneinfo import ZoneInfo

from download_polymarket_temperature_city_history import parse_time
from generate_polymarket_weather_city_starts import market_date_from_slug
from restore_weather_price_archives import metadata_error

ROOT=Path(__file__).resolve().parents[1]
OUT=ROOT/'output/weather/asia_19_entry_1h_floor45_90_98'
ENTRIES=tuple(range(90,99))


def read(path):
    with path.open() as f:return list(csv.DictReader(f))


def near(value,expected):
    assert math.isclose(float(value),expected,rel_tol=0,abs_tol=1e-9),(value,expected)


def independent_day(p,day,zone,floor=45):
    event=p['event'];start=parse_time(event.get('startDate') or event.get('creationDate'));close=parse_time(event.get('closedTime'))
    error=p.get('exclusion');meta_error=metadata_error(p['metadata'])
    if start is None or close is None or close<=start:error='invalid_actual_closed_time'
    elif meta_error:error=meta_error
    elif p.get('fidelity_minutes')!=1:error='not_minute_fidelity'
    if error:return error,{q:dict(status='excluded',reason=error,base_status='excluded') for q in ENTRIES}
    meta={m['yes_token']:m for m in p['metadata']}
    if any(parse_time(m['event_start_utc'])!=start or parse_time(m['event_closed_utc'])!=close or m['market_date']!=day or m['event_slug']!=event['slug'] for m in meta.values()):
        error='event_metadata_mismatch'
    elif set(meta)!=set(p['histories']):error='incomplete_token_set'
    updates=[]
    if not error:
        for token,values in p['histories'].items():
            dedup={}
            for value in values:
                t,price=value.get('t'),value.get('p')
                if (isinstance(t,bool) or not isinstance(t,(int,float)) or not math.isfinite(t) or t!=int(t)
                    or isinstance(price,bool) or not isinstance(price,(int,float)) or not 0<=price<=1):
                    error='invalid_price_points';break
                if start<=t<close:
                    if t in dedup and dedup[t]!=price:error='conflicting_same_timestamp_prices';break
                    dedup[t]=price
            if error:break
            updates.extend((t,token,price) for t,price in dedup.items())
    if error:return error,{q:dict(status='excluded',reason=error,base_status='excluded') for q in ENTRIES}
    updates.sort();latest={};first={};positive_panel=False
    for t,group in groupby(updates,key=lambda x:x[0]):
        changes=list(group)
        for when,k,price in changes:latest[k]=(when,price)
        fresh=len(latest)==len(meta) and all(t-when<=300 for when,_ in latest.values())
        positive_panel|=len(latest)==len(meta) and all(t-when<300 for when,_ in latest.values())
        for q in ENTRIES:
            if q in first:continue
            hits=[(k,price) for _,k,price in changes if price>=q/100]
            if len(hits)>1:first[q]=dict(error='ambiguous_first_threshold')
            elif hits:
                token,price=hits[0]
                first[q]=dict(entry_ts=t,token=token,entry_price=price,fresh=fresh)
    local=lambda t:datetime.fromtimestamp(t,timezone.utc).astimezone(zone).isoformat()
    base={}
    if not positive_panel:error='no_complete_fresh_panel'
    for q in ENTRIES:
        reason=error
        f=first.get(q)
        if not reason and local(start)[:10]>day:reason='event_start_after_target_day'
        if not reason:
            if f is None:reason='no_observed_threshold'
            elif f.get('error'):reason=f['error']
            elif f['entry_price']==1:reason='first_observed_at_100_no_entry'
            elif not f['fresh']:reason='incomplete_or_stale_first_entry_panel'
        if reason:
            base[q]=dict(status='excluded',reason=reason,base_status='excluded')
        else:
            base[q]=dict(base_status='trade',entry_ts=f['entry_ts'],entry_price=f['entry_price'],token=f['token'],
                entry_local=local(f['entry_ts']),closed_local=local(close),bucket=meta[f['token']]['bucket_title'],
                final_winner=meta[f['token']]['is_winner']=='true')
    # Query all candidate lookbacks in one sweep, independently of production's binary searches.
    query_times=sorted({t for r in base.values() if r['base_status']=='trade' for t in range(r['entry_ts']-3600,r['entry_ts'],60)})
    panels={};latest={};cursor=0
    for t in query_times:
        while cursor<len(updates) and updates[cursor][0]<=t:
            when,k,price=updates[cursor];latest[k]=(when,price);cursor+=1
        fresh=t>=start and len(latest)==len(meta) and all(t-when<=300 for when,_ in latest.values())
        panels[t]={k:value for k,(_,value) in latest.items()} if fresh else None
    for q,r in base.items():
        if r['base_status']!='trade':continue
        prices=[panels[t][r['token']] for t in range(r['entry_ts']-3600,r['entry_ts'],60) if panels[t] is not None]
        complete=len(prices)==60
        hold=int(r['final_winner'])/r['entry_price']-1
        r.update(history_complete=complete,history_observed_minutes=len(prices),candidate_proxy_pnl_usd=hold,
                 history_min_price_cents=min(prices)*100 if complete else None,
                 history_max_price_cents=max(prices)*100 if complete else None)
        if not complete:r.update(status='excluded',reason='incomplete_or_stale_1h_history',stake_proxy_pnl_usd=None)
        elif min(prices)*100+1e-9<floor:r.update(status='skip_filter',reason=f'history_price_below_{floor}c',stake_proxy_pnl_usd=0.0)
        else:r.update(status='buy_hold',reason='',stake_proxy_pnl_usd=hold)
    return error,base


def validate_city(ident,output=OUT):
    out=output/'cities'/str(ident);s=json.loads((out/'summary.json').read_text());zone=ZoneInfo(s['city']['timezone'])
    source_path=ROOT/s['source_inventory'];assert hashlib.sha256(source_path.read_bytes()).hexdigest()==s['source_inventory_sha256']
    source=json.loads(source_path.read_text());source_audits={a['market_date']:a for a in source['audit']}
    manifest=ROOT/s['discovery_manifest'];assert hashlib.sha256(manifest.read_bytes()).hexdigest()==s['discovery_manifest_sha256']
    discovery=json.loads(manifest.read_text())
    dates=set(discovery['dates']) if 'dates' in discovery else {market_date_from_slug(e).isoformat() for e in discovery['events']}
    assert dates==set(source_audits)
    rows=read(out/'entry_decisions.csv');audits={r['market_date']:r for r in read(out/'daily_audit.csv')}
    keys={(int(r['threshold_cents']),r['market_date']):r for r in rows}
    assert len(keys)==len(rows)==s['archived_days']*9 and set(audits)==dates
    raw_expected={};points=0
    for index,day in enumerate(sorted(dates),1):
        a=audits[day];assert a['source']==source_audits[day]['source'] and a['sha256']==source_audits[day]['sha256']
        raw=(ROOT/a['source']).read_bytes();assert hashlib.sha256(raw).hexdigest()==a['sha256']
        p=json.loads(gzip.decompress(raw));parsed=market_date_from_slug(p['event'])
        if parsed is not None:
            if parsed.isoformat()!=day:
                assert p.get('market_date')==day and {m['market_date'] for m in p['metadata']}=={day}
                ends={m.get('event_end_utc') for m in p['metadata']};assert len(ends)==1 and None not in ends and '' not in ends
                assert market_date_from_slug(dict(p['event'],endDate=next(iter(ends)))).isoformat()==day
        else:
            assert p.get('market_date')==day
            assert not p['metadata'] or {m['market_date'] for m in p['metadata']}=={day}
        n=sum(len(v) for v in p['histories'].values());points+=n;assert int(a['source_price_points'])==n
        error,expected=independent_day(p,day,zone,floor=s['parameters']['price_floor_cents']);assert (a['exclusion'] or None)==error
        for q,e in expected.items():
            r=keys[q,day];raw_expected[q,day]=e
            assert r['status']==e['status'] and (r['reason'] or '')==(e['reason'] or ''),(ident,day,q,r['status'],e)
            assert r['base_status']==e['base_status']
            if e['base_status']=='trade':
                for field in ('token','entry_local','bucket'):assert r[field]==e[field]
                assert int(r['entry_ts'])==e['entry_ts']
                near(r['entry_price'],e['entry_price']);near(r['candidate_proxy_pnl_usd'],e['candidate_proxy_pnl_usd'])
                assert (r['final_winner']=='True')==e['final_winner']
                assert (r['history_complete']=='True')==e['history_complete']
                assert int(r['history_observed_minutes'])==e['history_observed_minutes']
                if e['history_complete']:
                    near(r['history_min_price_cents'],e['history_min_price_cents']);near(r['history_max_price_cents'],e['history_max_price_cents'])
            if e['status']=='excluded':assert not r['stake_proxy_pnl_usd']
            else:near(r['stake_proxy_pnl_usd'],e['stake_proxy_pnl_usd'])
            if e['status']=='buy_hold':
                near(r['exit_price'],int(e['final_winner']));assert r['exit_local']==e['closed_local'] and r['exit_kind']=='settlement'
            elif e['base_status']=='trade':assert not r['exit_price'] and not r['exit_local']
        if index%80==0:print(f"VERIFY {s['city']['name_cn']} {index}/{len(dates)}",flush=True)
    assert points==s['price_points']
    common=set.intersection(*[{day for (entry,day),e in raw_expected.items() if entry==q and e['status']!='excluded'} for q in ENTRIES])
    assert common==set(s['common_dates']) and len(common)==s['common_days']
    for r in rows:assert (r['in_common_cohort']=='True')==(r['market_date'] in common)
    for rule in s['grid']:
        q=rule['threshold_cents'];all_rows=[r for (entry,day),r in keys.items() if entry==q]
        eligible=[r for r in all_rows if r['market_date'] in common];buys=[r for r in eligible if r['status']=='buy_hold'];skips=[r for r in eligible if r['status']=='skip_filter']
        pnl=math.fsum(float(r['stake_proxy_pnl_usd']) for r in buys);baseline=math.fsum(float(r['candidate_proxy_pnl_usd']) for r in eligible)
        assert rule['common_days']==len(common) and rule['trades']==len(buys) and rule['skipped']==len(skips)
        assert rule['winners']==sum(r['final_winner']=='True' for r in buys)
        assert rule['losses']==sum(r['final_winner']=='False' for r in buys)
        assert rule['avoided_losers']==sum(r['final_winner']=='False' for r in skips)
        assert rule['skipped_winners']==sum(r['final_winner']=='True' for r in skips)
        near(rule['total_stake_proxy_pnl_usd'],pnl);near(rule['baseline_total_proxy_usd'],baseline);near(rule['delta_vs_baseline'],pnl-baseline)
        near(rule['mean_common_day_proxy_usd'],pnl/len(common))
        if buys:
            near(rule['mean_trade_proxy_usd'],pnl/len(buys));near(rule['mean_entry_price_cents'],100*math.fsum(float(r['entry_price']) for r in buys)/len(buys))
        else:assert rule['mean_trade_proxy_usd'] is None and rule['mean_entry_price_cents'] is None
        assert rule['exact_threshold_observations']==sum(abs(float(r['entry_price'])*100-q)<1e-9 for r in buys)
        coverage=s['coverage_by_entry'][str(q)]
        assert coverage['base_observable_days']==sum(r['base_status']=='trade' for r in all_rows)
        assert coverage['own_observable_days']==sum(r['status']!='excluded' for r in all_rows)
        assert coverage['own_buy_count']==sum(r['status']=='buy_hold' for r in all_rows)
        assert coverage['exclusion_counts']==dict(Counter(r['reason'] for r in all_rows if r['status']=='excluded'))
        assert coverage['baseline_losers_outside_common']==sum(r['base_status']=='trade' and r['final_winner']=='False' and r['market_date'] not in common for r in all_rows)
    assert s['grid']==sorted(s['grid'],key=lambda r:(-r['total_stake_proxy_pnl_usd'],-r['trades'],r['threshold_cents']))
    assert s['selected_rule']==s['grid'][0]
    selected=read(out/'selected_daily.csv');assert selected==[r for r in rows if int(r['threshold_cents'])==s['selected_rule']['threshold_cents']]
    assert len(selected)==s['archived_days']
    assert s['selected_own_observable_days']==sum(r['status']!='excluded' for r in selected)
    assert s['selected_own_trades']==sum(r['status']=='buy_hold' for r in selected)
    near(s['selected_own_total_proxy_usd'],math.fsum(float(r['stake_proxy_pnl_usd']) for r in selected if r['status']!='excluded'))
    assert read(out/'loss_cases.csv')==[r for r in rows if r['status']=='buy_hold' and r['final_winner']=='False']
    excluded=read(out/'excluded_dates.csv')
    assert len(excluded)==(s['archived_days']-len(common))*9
    for r in excluded:
        feature=keys[int(r['threshold_cents']),r['market_date']]
        assert r['market_date'] not in common
        assert r['reason']==(feature['reason'] if feature['status']=='excluded' else 'another_threshold_unobservable')
    if ident==49 and s['parameters']['price_floor_cents']==45:
        old=json.loads((ROOT/'output/weather/qingdao_entry_stability_90_98/summary.json').read_text());old_dates=set(old['common_dates'])
        for q in ENTRIES:
            chosen=[r for (entry,day),r in keys.items() if entry==q and day in old_dates and r['status']=='buy_hold']
            ref=next(r for r in old['grid'] if r['threshold_cents']==q and r['id']=='floor45_60m')
            assert len(chosen)==ref['trades'] and sum(r['final_winner']=='False' for r in chosen)==ref['retained_losers']
            near(ref['total_stake_proxy_pnl_usd'],math.fsum(float(r['stake_proxy_pnl_usd']) for r in chosen))
    result=dict(passed=True,city_id=ident,source_files_sha256_checked=len(dates),decision_rows=len(rows),common_days=len(common),price_points=points)
    (out/'validation.json').write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n')
    print(f"VERIFIED {s['city']['name_cn']} {len(dates)} source files",flush=True)
    return result


def main():
    p=argparse.ArgumentParser();p.add_argument('--workers',type=int,default=3);args=p.parse_args()
    s=json.loads((OUT/'summary.json').read_text());ids=[c['city']['id'] for c in s['cities']]
    expected={1,2,3,4,5,6,7,8,9,10,11,12,13,39,40,48,49,50,51}
    assert len(ids)==len(set(ids))==19 and set(ids)==expected and not s['partial']
    results=[]
    with ProcessPoolExecutor(max_workers=args.workers) as pool:
        jobs=[pool.submit(validate_city,i) for i in ids]
        for job in as_completed(jobs):results.append(job.result())
    assert s['archived_city_days']==sum(r['source_files_sha256_checked'] for r in results)
    assert s['common_city_days']==sum(r['common_days'] for r in results)
    assert s['price_points']==sum(r['price_points'] for r in results)
    assert s['cities']==sorted(s['cities'],key=lambda c:(-c['selected_rule']['total_stake_proxy_pnl_usd'],c['city']['id']))
    for c in s['cities']:assert c==json.loads((OUT/'cities'/str(c['city']['id'])/'summary.json').read_text())
    root_grid=read(OUT/'grid.csv');assert len(root_grid)==171
    for row in root_grid:
        c=next(c for c in s['cities'] if c['city']['id']==int(row['city_id']))
        r=next(r for r in c['grid'] if r['threshold_cents']==int(row['threshold_cents']))
        near(row['total_stake_proxy_pnl_usd'],r['total_stake_proxy_pnl_usd']);assert int(row['trades'])==r['trades']
    result=dict(passed=True,cities=len(results),source_files_sha256_checked=s['archived_city_days'],
                decision_rows=sum(r['decision_rows'] for r in results),common_city_days=s['common_city_days'],
                price_points=s['price_points'],rules=171,
                method='all raw days, global update and query-time sweeps; local dates, first crossings, 60 past panels, decisions and fixed-stake payouts',
                city_results=sorted(results,key=lambda r:r['city_id']))
    (OUT/'validation.json').write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n')
    print(json.dumps({k:v for k,v in result.items() if k!='city_results'},ensure_ascii=False))


if __name__=='__main__':main()
