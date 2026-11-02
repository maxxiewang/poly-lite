#!/usr/bin/env python3
"""Independent first-stop and adjacent-timestamp-gap validation, frozen entries."""
import argparse
import csv
import gzip
import hashlib
import json
import math
from concurrent.futures import ProcessPoolExecutor,as_completed
from datetime import datetime,timezone
from pathlib import Path
from zoneinfo import ZoneInfo

from download_polymarket_temperature_city_history import parse_time

ROOT=Path(__file__).resolve().parents[1]
SOURCE=ROOT/'output/weather/asia_19_entry_1h_floor45_90_98'
OUT=ROOT/'output/weather/asia_19_selected_entry_stops_65_75'
POLICIES=('hold','stop75','stop65')


def read(path):
    with path.open() as f:return list(csv.DictReader(f))


def near(a,b):
    assert math.isclose(float(a),float(b),rel_tol=0,abs_tol=1e-9),(a,b)


def independently_aggregate(rows,rule):
    eligible=[r for r in rows if r['in_exit_common']=='True' and r['policy']==rule['policy']]
    assert all(r['status']!='excluded' for r in eligible)
    trades=[r for r in eligible if r['status']=='trade']
    stops=[r for r in trades if r['exit_kind']=='stop']
    lost=[r for r in stops if r['final_winner']=='False'];won=[r for r in stops if r['final_winner']=='True']
    assert rule['common_city_days']==len(eligible) and rule['trades']==len(trades) and rule['skipped']==len(eligible)-len(trades)
    counts=dict(original_losers=sum(r['final_winner']=='False' for r in trades),stop_count=len(stops),
        stopped_final_losers=len(lost),positive_recovery_losers=sum(float(r['exit_price'])>0 for r in lost),
        stopped_final_winners=len(won),zero_price_stop_count=sum(float(r['exit_price'])==0 for r in stops),
        stop_price_at_most_10c_count=sum(float(r['exit_price'])<=.1 for r in stops),
        jumped_below_stop_count=sum(float(r['exit_price'])*100<float(r['stop_cents'])-1e-9 for r in stops),
        exact_stop_observations=sum(abs(float(r['exit_price'])*100-float(r['stop_cents']))<1e-9 for r in stops),
        profitable_exits=sum(float(r['stake_proxy_pnl_usd'])>0 for r in trades),
        losing_exits=sum(float(r['stake_proxy_pnl_usd'])<0 for r in trades))
    for k,value in counts.items():assert rule[k]==value,(k,rule[k],value)
    total=math.fsum(float(r['stake_proxy_pnl_usd']) for r in trades)
    delta=math.fsum(float(r['delta_vs_hold_usd']) for r in trades)
    saved=math.fsum(float(r['delta_vs_hold_usd']) for r in lost)
    cost=-math.fsum(float(r['delta_vs_hold_usd']) for r in won)
    near(rule['total_stake_proxy_pnl_usd'],total);near(rule['delta_vs_hold_usd'],delta)
    near(rule['saved_losing_proxy_usd'],saved);near(rule['sacrificed_winning_proxy_usd'],cost);near(delta,saved-cost)
    if trades:near(rule['mean_trade_proxy_usd'],total/len(trades))
    else:assert rule['mean_trade_proxy_usd'] is None


def validate_city(city):
    ident=city['city']['id'];out=OUT/'cities'/str(ident)
    s=json.loads((out/'summary.json').read_text());input_path=SOURCE/'cities'/str(ident)/'selected_daily.csv'
    assert hashlib.sha256(input_path.read_bytes()).hexdigest()==s['source_selected_daily_sha256']
    inputs=read(input_path);rows=read(out/'candidate_daily.csv');audits={r['market_date']:r for r in read(out/'source_audit.csv')}
    source=json.loads((ROOT/city['source_inventory']).read_text());inventory={a['market_date']:a for a in source['audit']}
    keyed={(r['market_date'],r['policy']):r for r in rows};assert len(keyed)==len(rows)==len(inputs)*3
    loss_audit={r['market_date']:r for r in read(out/'loss_path_audit.csv')}
    opened=0;count=0;raw_losses=0
    zone=ZoneInfo(city['city']['timezone']);local=lambda t:datetime.fromtimestamp(t,timezone.utc).astimezone(zone).isoformat()
    for src in inputs:
        day=src['market_date'];a=audits[day];ref=inventory[day]
        assert a['source']==ref['source'] and a['sha256']==ref['sha256']
        raw=(ROOT/a['source']).read_bytes();assert hashlib.sha256(raw).hexdigest()==ref['sha256']
        for policy in POLICIES:
            r=keyed[day,policy]
            assert int(r['city_id'])==ident and int(r['threshold_cents'])==city['selected_rule']['threshold_cents']
            assert r['source_status']==src['status'] and r['in_previous_common']==src['in_common_cohort']
            for k in ('token','entry_local','bucket'):assert r[k]==src[k]
            if src['status']!='buy_hold':
                assert r['status']==src['status'] and r['reason']==src['reason'] and not r['exit_price']
                if src['status']=='skip_filter':near(r['stake_proxy_pnl_usd'],0)
                else:assert not r['stake_proxy_pnl_usd']
        if src['status']!='buy_hold':continue
        opened+=1;p=json.loads(gzip.decompress(raw));entry=int(src['entry_ts']);price=float(src['entry_price'])
        start=parse_time(p['event'].get('startDate') or p['event'].get('creationDate'));close=parse_time(p['event']['closedTime'])
        assert start<=entry<close
        winners=[m['yes_token'] for m in p['metadata'] if m['is_winner']=='true'];assert len(winners)==1
        winner=winners[0]==src['token'];assert winner==(src['final_winner']=='True')
        target=next(m for m in p['metadata'] if m['yes_token']==src['token']);assert target['bucket_title']==src['bucket']
        points=sorted({(x['t'],x['p']) for x in p['histories'][src['token']] if start<=x['t']<close})
        assert (entry,price) in points
        hold=int(winner)/price-1;near(src['stake_proxy_pnl_usd'],hold)
        if not winner:raw_losses+=1;assert day in loss_audit
        for policy in POLICIES:
            r=keyed[day,policy];near(r['entry_price'],price);assert int(r['entry_ts'])==entry
            near(r['hold_proxy_pnl_usd'],hold)
            hit=None;gap=0
            if policy!='hold':
                stop=int(policy[4:]);hit=next(((t,q) for t,q in points if t>entry and q<=stop/100),None)
                until=hit[0] if hit else close
                timestamps=[entry]+[t for t,q in points if entry<t<until]+[until]
                gap=sum(max(0,b-a-300) for a,b in zip(timestamps,timestamps[1:]))
                assert (r['stop_observed']=='True')==(hit is not None)
                near(r['monitor_gap_seconds'],gap);assert (r['path_eligible']=='True')==(gap==0)
                if hit:
                    near(r['observed_stop_price'],hit[1]);assert r['observed_stop_local']==local(hit[0])
                else:assert not r['observed_stop_price'] and not r['observed_stop_local']
                if not winner:
                    audit=loss_audit[day]
                    for k in ('stop_observed','observed_stop_local','observed_stop_price','monitor_gap_seconds','path_eligible','status','stake_proxy_pnl_usd','delta_vs_hold_usd'):
                        assert audit[f'stop{stop}_{k}']==r[k]
            if gap:
                assert r['status']=='excluded' and r['reason']=='held_token_monitoring_gap'
                assert not r['stake_proxy_pnl_usd'] and not r['delta_vs_hold_usd'] and not r['exit_price']
            else:
                q=hit[1] if hit else int(winner);until=hit[0] if hit else close
                assert r['status']=='trade' and r['exit_kind']==('stop' if hit else 'settlement')
                near(r['exit_price'],q);assert r['exit_local']==local(until)
                near(r['stake_proxy_pnl_usd'],q/price-1);near(r['delta_vs_hold_usd'],(q-int(winner))/price)
            count+=1
        if opened%50==0:print(f"VERIFY EXITS {city['city']['name_cn']} {opened}",flush=True)
    previous=set(city['common_dates'])
    common=previous & set.intersection(*[{r['market_date'] for r in rows if r['policy']==policy and r['status']!='excluded'} for policy in POLICIES])
    assert previous==set(s['previous_common_dates']) and common==set(s['common_dates'])
    assert len(common)==s['common_days'] and len(previous-common)==s['dropped_common_days']
    for r in rows:assert (r['in_exit_common']=='True')==(r['market_date'] in common)
    assert s['decompressed_entry_files']==s['selected_own_trades']==opened and s['selected_own_losers']==raw_losses==len(loss_audit)
    dropped=read(out/'dropped_dates.csv');assert {r['market_date'] for r in dropped}==previous-common
    assert s['dropped_previous_losers']==sum(keyed[day,'hold']['final_winner']=='False' for day in previous-common)
    for rule in s['grid']:independently_aggregate(rows,rule)
    assert len({r['trades'] for r in s['grid']})==1
    result=dict(passed=True,city_id=ident,source_files_sha256_checked=len(inputs),entry_paths=opened,
                trade_policy_rows_checked=count,decision_rows=len(rows),paired_trades=s['grid'][0]['trades'])
    (out/'validation.json').write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n')
    print(f"VERIFIED EXITS {city['city']['name_cn']}",flush=True)
    return result


def main():
    p=argparse.ArgumentParser();p.add_argument('--workers',type=int,default=3);args=p.parse_args()
    parent=json.loads((SOURCE/'summary.json').read_text());s=json.loads((OUT/'summary.json').read_text())
    assert hashlib.sha256((SOURCE/'summary.json').read_bytes()).hexdigest()==s['source_summary_sha256']
    assert s['city_count']==parent['city_count']==19
    results=[]
    with ProcessPoolExecutor(max_workers=args.workers) as pool:
        jobs=[pool.submit(validate_city,c) for c in parent['cities']]
        for job in as_completed(jobs):results.append(job.result())
    rows=read(OUT/'candidate_daily.csv');assert len(rows)==parent['archived_city_days']*3==sum(r['decision_rows'] for r in results)
    assert len({(r['city_id'],r['market_date'],r['policy']) for r in rows})==len(rows)
    for c in s['cities']:
        child=OUT/'cities'/str(c['city']['id'])
        assert c==json.loads((child/'summary.json').read_text())
        assert read(child/'candidate_daily.csv')==[r for r in rows if int(r['city_id'])==c['city']['id']]
        assert read(child/'selected_daily.csv')==[r for r in rows if int(r['city_id'])==c['city']['id'] and r['policy']==s['selected_policy']]
    for rule in s['grid']:independently_aggregate(rows,rule)
    assert s['grid']==sorted(s['grid'],key=lambda r:(-r['total_stake_proxy_pnl_usd'],POLICIES.index(r['policy'])))
    assert s['selected_policy']==s['grid'][0]['policy']
    selected=read(OUT/'selected_daily.csv');assert selected==[r for r in rows if r['policy']==s['selected_policy']]
    assert len(selected)==parent['archived_city_days']
    assert read(OUT/'stop_events.csv')==[r for r in rows if r['status']=='trade' and r['exit_kind']=='stop']
    assert read(OUT/'winner_stop_events.csv')==[r for r in rows if r['status']=='trade' and r['exit_kind']=='stop' and r['final_winner']=='True']
    assert read(OUT/'paired_stop_events.csv')==[r for r in rows if r['in_exit_common']=='True' and r['status']=='trade' and r['exit_kind']=='stop']
    assert read(OUT/'paired_winner_stop_events.csv')==[r for r in rows if r['in_exit_common']=='True' and r['status']=='trade' and r['exit_kind']=='stop' and r['final_winner']=='True']
    audit=read(OUT/'loss_path_audit.csv');assert len(audit)==s['original_loss_audit_rows']==52
    assert sum(r['in_previous_common']=='True' for r in audit)==s['previous_losers']==49
    assert sum(c['common_days'] for c in s['cities'])==s['common_city_days']
    assert sum(r['source_files_sha256_checked'] for r in results)==s['archived_city_days']
    result=dict(passed=True,cities=19,source_files_sha256_checked=s['archived_city_days'],
        decision_rows=len(rows),entry_paths=sum(r['entry_paths'] for r in results),
        trade_policy_rows_checked=sum(r['trade_policy_rows_checked'] for r in results),
        paired_trades=s['grid'][0]['trades'],common_city_days=s['common_city_days'],
        original_losses_audited=len(audit),selected_policy=s['selected_policy'],
        method='frozen independently validated entries; raw first low before actual close, adjacent timestamp gaps, paired PnL and false-stop reconciliation',
        city_results=sorted(results,key=lambda r:r['city_id']))
    (OUT/'validation.json').write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n')
    print(json.dumps({k:v for k,v in result.items() if k!='city_results'},ensure_ascii=False))


if __name__=='__main__':main()
