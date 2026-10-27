#!/usr/bin/env python3
"""Reconcile exported CSVs and independently replay one real day per city."""
from __future__ import annotations
import argparse
from collections import defaultdict
from datetime import datetime
import csv
import gzip
import json
import math
from pathlib import Path

from download_polymarket_temperature_city_history import parse_time

ROOT=Path(__file__).resolve().parents[1]
DEFAULT=ROOT/'output/weather/first_observed_price_bands_47_cities'


def validate(output):
    summary=json.loads((output/'summary.json').read_text())
    cities=summary['cities'];groups=defaultdict(list);keys=set()
    with (output/'daily_first_observed.csv').open(newline='') as f:
        for row in csv.DictReader(f):
            key=(int(row['city_id']),row['market_date'],int(row['band_index']))
            if key in keys:raise ValueError('Duplicate city-day-band row')
            keys.add(key);idx=key[2];price=float(row['entry_price'])
            lo,hi=((.8,.85),(.85,.9),(.9,.95),(.95,1.))[idx]
            if not lo<=price<hi:raise ValueError('Entry outside disjoint actual-price band')
            if row['final_winner_is_higher']=='True' and row['failed']!='True':raise ValueError('Upward settlement not a failure')
            if not math.isclose(float(row['stake_proxy_pnl_usd']),-1 if row['failed']=='True' else 1/price-1,abs_tol=1e-10):raise ValueError('Incorrect one-dollar payout')
            groups[(key[0],idx)].append(row)
    samples=0
    for city in cities:
        ident=city['city']['id']
        for idx,grid in enumerate(city['grid']):
            rows=groups[(ident,idx)]
            if len(rows)!=grid['valid_entries']:raise ValueError('Signal count mismatch')
            if sum(r['failed']=='True' for r in rows)!=grid['final_losses']:raise ValueError('Loss count mismatch')
            if sum(r['final_winner_is_higher']=='True' for r in rows)!=grid['upward_settlement_count']:raise ValueError('Upward count mismatch')
            if not math.isclose(math.fsum(float(r['stake_proxy_pnl_usd']) for r in rows),grid['total_stake_proxy_pnl_usd'],abs_tol=1e-8):raise ValueError('Aggregate payout mismatch')
        if not city['daily']:continue
        # Deliberately do not call the production replay or favourite function.
        day=city['daily'][0]['market_date']
        audit=next(a for a in city['audit'] if a['market_date']==day)
        payload=json.loads(gzip.decompress((ROOT/audit['source']).read_bytes()))
        meta={m['yes_token']:m for m in payload['metadata']}
        start=parse_time(payload['event'].get('startDate') or payload['event'].get('creationDate'))
        stop=parse_time(payload['event']['closedTime']);updates=defaultdict(list)
        for token,points in payload['histories'].items():
            for p in points:
                if start<=p['t']<stop and 0<=p['p']<=1:updates[int(p['t'])].append((token,p['p']))
        latest={};first={};tokens=list(meta)
        for t,changes in sorted(updates.items()):
            for token,price in changes:latest[token]=(t,price)
            if any(k not in latest or t-latest[k][0]>300 for k in tokens):continue
            token=min(tokens,key=lambda k:(-latest[k][1],float(meta[k]['bucket_threshold']),meta[k]['bucket_title'],k))
            price=latest[token][1]
            index=next((i for i,(lo,hi) in enumerate(((.8,.85),(.85,.9),(.9,.95),(.95,1.))) if lo<=price<hi),None)
            if index is not None and index not in first:first[index]=(t,price,token)
        expected={r['band_index']:r for r in city['daily'] if r['market_date']==day}
        if first.keys()!=expected.keys():raise ValueError('First observed price-band set differs')
        for idx,(t,price,token) in first.items():
            row=expected[idx]
            if int(datetime.fromisoformat(row['entry_local']).timestamp())!=t or row['entry_price']!=price or row['entry_bucket']!=meta[token]['bucket_title']:raise ValueError('Independent first entry differs')
        samples+=1
    if len(keys)!=summary['observations'] or len(cities)!=summary['city_count']:raise ValueError('Population count mismatch')
    if sum(len(c['audit']) for c in cities)!=summary['archived_city_days']:raise ValueError('Market-day count mismatch')
    if sum(a['price_points'] for c in cities for a in c['audit'])!=summary['price_points']:raise ValueError('Raw price-point count mismatch')
    # Confirm none of the previously delivered 19-city results changed.
    old=json.loads((ROOT/'output/weather/first_observed_price_bands_80_100/summary.json').read_text())
    old_by_id={c['city']['id']:c for c in old['cities']};regression_cities=0
    for city in cities:
        if city['source_family']!='original_19' or summary['partial']:continue
        for actual,previous in zip(city['grid'],old_by_id[city['city']['id']]['grid']):
            for field in ('valid_entries','upward_settlement_count','final_losses'):
                if actual[field]!=previous[field]:raise ValueError('Original 19-city counts changed')
            if not math.isclose(actual['total_stake_proxy_pnl_usd'],previous['total_stake_proxy_pnl_usd'],abs_tol=1e-8):raise ValueError('Original 19-city proxy payout changed')
        regression_cities+=1
    result=dict(passed=True,cities=len(cities),statistic_cells=len(cities)*4,observations=len(keys),
                independently_replayed_sample_days=samples,original_city_regressions=regression_cities,
                archived_city_days=summary['archived_city_days'],price_points=summary['price_points'],partial=summary['partial'])
    (output/'validation.json').write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n')
    return result


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output',type=Path,default=DEFAULT)
    args=parser.parse_args();print(json.dumps(validate(args.output),ensure_ascii=False))


if __name__=='__main__':main()
