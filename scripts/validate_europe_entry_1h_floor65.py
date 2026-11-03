#!/usr/bin/env python3
"""Validate all Europe raw days plus own-cohort statistics and global ranking."""
import argparse
import hashlib
import json
import math
from concurrent.futures import ProcessPoolExecutor,as_completed

from backtest_europe_entry_1h_floor65 import IDS,OUT,ROOT,read
from validate_asia_entry_1h_floor45 import near,validate_city


def csv_matches(row,expected):
    for k,v in expected.items():assert row[k]==('' if v is None else str(v)),(k,row.get(k),v)


def validate_exports(s,results,raw_checks_reused=False,output=OUT):
    all_daily=[];all_rules=[];losses=[]
    for c in s['cities']:
        ident=c['city']['id'];out=output/'cities'/str(ident)
        assert c==json.loads((out/'summary.json').read_text())
        rows=read(out/'entry_decisions.csv');selected=read(out/'selected_daily.csv')
        assert hashlib.sha256((out/'selected_daily.csv').read_bytes()).hexdigest()==c['selected_decisions_sha256']
        for r in c['grid']:
            own=[x for x in rows if int(x['threshold_cents'])==r['threshold_cents']]
            buys=[x for x in own if x['status']=='buy_hold']
            assert r['own_trades']==len(buys)
            assert r['own_losses']==sum(x['final_winner']=='False' for x in buys)
            assert r['own_observable_days']==sum(x['status']!='excluded' for x in own)
            total=math.fsum(float(x['stake_proxy_pnl_usd']) for x in buys);near(r['own_total_proxy_usd'],total)
            if buys:near(r['own_mean_trade_proxy_usd'],total/len(buys))
            else:assert r['own_mean_trade_proxy_usd'] is None
            assert r['historical_zero_loss_candidate']==(r['trades']>0 and r['losses']==0 and r['own_losses']==0)
            all_rules.append(dict(city_id=ident,city=c['city']['name_cn'],**r))
        best=c['selected_rule']
        assert c['selected_own_losses']==best['own_losses']
        assert c['positive_threshold_count']==sum(r['total_stake_proxy_pnl_usd']>0 for r in c['grid'])
        assert c['positive_own_threshold_count']==sum(r['own_total_proxy_usd']>0 for r in c['grid'])
        assert c['zero_loss_thresholds']==[r['threshold_cents'] for r in c['grid'] if r['historical_zero_loss_candidate']]
        all_daily.extend(dict(city_id=str(ident),city=c['city']['name_cn'],**r) for r in selected)
        case_rows=read(out/'selected_loss_cases.csv');expected=[r for r in selected if r['status']=='buy_hold' and r['final_winner']=='False']
        assert len(case_rows)==len(expected)==best['own_losses']
        for row,original in zip(case_rows,expected):
            assert row['market_date']==original['market_date'] and row['token']==original['token']
            assert row['bought_bucket']==original['bucket'] and row['entry_local']==original['entry_local']
            assert row['in_common_cohort']==original['in_common_cohort'];near(row['entry_price'],float(original['entry_price']))
        losses.extend(case_rows)
    assert s['cities']==sorted(s['cities'],key=lambda c:(-c['selected_rule']['total_stake_proxy_pnl_usd'],c['city']['id']))
    expected_grid=sorted(all_rules,key=lambda r:(-r['total_stake_proxy_pnl_usd'],-r['trades'],r['city_id'],r['threshold_cents']))
    expected_count=len(s['cities'])*9
    assert s['grid']==expected_grid and len(expected_grid)==expected_count
    exported_grid=read(output/'grid.csv');assert len(exported_grid)==expected_count
    for a,b in zip(exported_grid,expected_grid):csv_matches(a,b)
    ranking=read(output/'city_ranking.csv');assert len(ranking)==len(s['cities'])
    for row,c in zip(ranking,s['cities']):
        csv_matches(row,dict(city_id=c['city']['id'],city=c['city']['name_cn'],timezone=c['city']['timezone'],
                             archived_days=c['archived_days'],**c['selected_rule']))
    order=lambda r:(int(r['city_id']),r['market_date'])
    exported_daily=read(output/'selected_daily.csv')
    assert len({(r['city_id'],r['market_date']) for r in exported_daily})==len(exported_daily)
    assert sorted(exported_daily,key=order)==sorted(all_daily,key=order)
    assert sorted(read(output/'selected_loss_cases.csv'),key=order)==sorted(losses,key=order)
    zeros=[r for r in expected_grid if r['historical_zero_loss_candidate']]
    exported=read(output/'zero_loss_candidates.csv');assert len(exported)==len(zeros)
    for a,b in zip(exported,zeros):csv_matches(a,b)
    bestzero=[next(r for r in zeros if r['city_id']==i) for i in sorted({r['city_id'] for r in zeros})]
    bestzero.sort(key=lambda r:(-r['total_stake_proxy_pnl_usd'],r['city_id']))
    assert s['zero_loss_city_best']==bestzero and s['zero_loss_cities']==len(bestzero)
    exported_bestzero=read(output/'zero_loss_city_best.csv');assert len(exported_bestzero)==len(bestzero)
    for a,b in zip(exported_bestzero,bestzero):csv_matches(a,b)
    assert s['positive_best_cities']==sum(c['selected_rule']['total_stake_proxy_pnl_usd']>0 for c in s['cities'])
    assert s['archived_city_days']==sum(r['source_files_sha256_checked'] for r in results)
    assert s['common_city_days']==sum(r['common_days'] for r in results)
    assert s['price_points']==sum(r['price_points'] for r in results)
    assert s['selected_common_trades']==sum(c['selected_rule']['trades'] for c in s['cities'])
    assert s['selected_common_losses']==sum(c['selected_rule']['losses'] for c in s['cities'])
    assert s['selected_own_trades']==sum(c['selected_own_trades'] for c in s['cities'])
    assert s['selected_own_losses']==len(losses)
    config=json.loads((output/'research_configuration.json').read_text());assert config['production_enabled'] is False
    assert config['price_floor_cents']==65 and {r['city_id'] for r in config['cities']}=={c['city']['id'] for c in s['cities']}
    assert config['lookback_minutes']==60 and config['exit']=='hold_to_settlement'
    for c in s['cities']:
        assert next(r for r in config['cities'] if r['city_id']==c['city']['id'])['entry_threshold_cents']==c['selected_rule']['threshold_cents']
    result=dict(passed=True,cities=len(s['cities']),rules=expected_count,source_files_sha256_checked=s['archived_city_days'],
        decision_rows=sum(r['decision_rows'] for r in results),common_city_days=s['common_city_days'],
        price_points=s['price_points'],selected_known_losses=len(losses),zero_loss_cities=s['zero_loss_cities'],
        completed_raw_checks_reused_for_export_reconciliation=raw_checks_reused,
        method=f'all source days independently swept; first trigger, prior-hour floor65, local target dates, actual close, payouts, own/paired counts and {expected_count}-rule global ranking',
        city_results=sorted(results,key=lambda r:r['city_id']))
    (output/'validation.json').write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n')
    print(json.dumps({k:v for k,v in result.items() if k!='city_results'},ensure_ascii=False))


def main():
    p=argparse.ArgumentParser();p.add_argument('--workers',type=int,default=3)
    p.add_argument('--exports-only',action='store_true',help='Reuse completed per-city raw checks after checking artifact ages and every raw SHA256')
    args=p.parse_args();s=json.loads((OUT/'summary.json').read_text())
    assert not s['partial'] and s['city_count']==13 and {c['city']['id'] for c in s['cities']}==IDS
    assert s['parameters']['price_floor_cents']==65 and s['parameters']['entry_threshold_cents']==list(range(90,99))
    results=[]
    if args.exports_only:
        for c in s['cities']:
            child=OUT/'cities'/str(c['city']['id']);path=child/'validation.json';v=json.loads(path.read_text())
            assert v['passed'] and v['city_id']==c['city']['id'] and v['source_files_sha256_checked']==c['archived_days']
            assert v['common_days']==c['common_days'] and v['decision_rows']==c['archived_days']*9
            for name in ('summary.json','entry_decisions.csv','daily_audit.csv','selected_daily.csv','loss_cases.csv','excluded_dates.csv'):
                assert (child/name).stat().st_mtime_ns<=path.stat().st_mtime_ns,(child,name,'changed after raw validation; rerun full validation')
            inventory=ROOT/c['source_inventory']
            assert hashlib.sha256(inventory.read_bytes()).hexdigest()==c['source_inventory_sha256']
            for r in read(child/'daily_audit.csv'):
                assert hashlib.sha256((ROOT/r['source']).read_bytes()).hexdigest()==r['sha256']
            results.append(v)
    else:
        with ProcessPoolExecutor(max_workers=args.workers) as pool:
            jobs=[pool.submit(validate_city,i,OUT) for i in sorted(IDS)]
            for job in as_completed(jobs):results.append(job.result())
    validate_exports(s,results,raw_checks_reused=args.exports_only)


if __name__=='__main__':main()
