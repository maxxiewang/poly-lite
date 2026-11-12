"""Check export denominators, old-rule joins and raw first hits independently."""
import csv,gzip,json
from pathlib import Path
from bisect import bisect_right
from collections import Counter,defaultdict
from download_polymarket_temperature_city_history import parse_time
ROOT=Path(__file__).resolve().parents[1];OUT=ROOT/'output/weather/selected_18_high_price_reversal_audit'
def read(p):
    with p.open() as f:return list(csv.DictReader(f))
def main():
    rows=read(OUT/'threshold_touches.csv');cases=read(OUT/'loss_cases.csv');grid=read(OUT/'city_threshold_summary.csv');days=read(OUT/'daily_audit.csv')
    keys=[(r['city_id'],r['market_date'],r['token'],r['threshold_cents']) for r in rows];assert len(keys)==len(set(keys))
    assert cases==[r for r in rows if r['threshold_cents']=='90' and r['failed']=='True']
    assert len(days)==3709 and len(grid)==18*9
    for g in grid:
        subset=[r for r in rows if r['city_id']==g['city_id'] and r['threshold_cents']==g['threshold_cents']]
        valid=[r for r in subset if r['panel_fresh']=='True'];fail=[r for r in valid if r['failed']=='True']
        assert len(valid)==int(g['fresh_token_touches']) and len(fail)==int(g['failed_tokens'])
        assert len({r['market_date'] for r in fail})==int(g['failed_city_days'])
        assert sum(r['direction']=='higher' for r in fail)==int(g['upward_losses'])
        if valid:assert abs(float(g['loss_rate'])-len(fail)/len(valid))<1e-12
    old=read(ROOT/'output/weather/selected_18_cities_entry_1h_floor65/selected_daily.csv')
    expected={(r['city_id'],r['market_date'],r['token'],r['threshold_cents']) for r in old if r['status']=='buy_hold'}
    actual={(r['city_id'],r['market_date'],r['token'],r['threshold_cents']) for r in rows if r['exact_old_buy']=='True'}
    assert actual==expected,(len(actual),len(expected))
    assert sum(r['exact_old_buy']=='True' and r['failed']=='True' for r in rows)==sum(r['status']=='buy_hold' and r['final_winner']=='False' for r in old)
    # Every failed token at every threshold plus one winner per city: independent raw minimum and freshness.
    targets=defaultdict(list);winners=set()
    for r in rows:
        if r['failed']=='True' or r['city_id'] not in winners:
            targets[r['source']].append(r)
            if r['failed']=='False':winners.add(r['city_id'])
    checked=0
    for source,group in targets.items():
        p=json.loads(gzip.decompress((ROOT/source).read_bytes()));start=parse_time(p['event'].get('startDate') or p['event'].get('creationDate'));close=parse_time(p['event']['closedTime'])
        times={k:sorted(x['t'] for x in v if start<=x['t']<close) for k,v in p['histories'].items()}
        winner=next(m['yes_token'] for m in p['metadata'] if m['is_winner']=='true')
        for r in group:
            q=int(r['threshold_cents'])/100;t=min(x['t'] for x in p['histories'][r['token']] if start<=x['t']<close and x['p']>=q)
            assert t==float(r['first_observed_ts'])
            fresh=all((i:=bisect_right(ts,t)-1)>=0 and t-ts[i]<=300 for ts in times.values())
            assert fresh==(r['panel_fresh']=='True')
            assert (r['token']!=winner)==(r['failed']=='True');checked+=1
    result=dict(passed=True,unique_rows=len(rows),grid_rows=len(grid),daily_rows=len(days),old_buys_reconciled=len(expected),
        raw_first_hits_and_panels_checked=checked,all_failed_threshold_rows_checked=True)
    (OUT/'validation.json').write_text(json.dumps(result,indent=2)+'\n');print(result)
if __name__=='__main__':main()
