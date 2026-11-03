#!/usr/bin/env python3
"""Independent raw-day replay and export reconciliation for America 15 cities."""
import argparse
import json
from concurrent.futures import ProcessPoolExecutor,as_completed

from backtest_america_entry_1h_floor65 import IDS,OUT
from validate_asia_entry_1h_floor45 import validate_city
from validate_europe_entry_1h_floor65 import validate_exports


def main():
    p=argparse.ArgumentParser();p.add_argument('--workers',type=int,default=3);args=p.parse_args()
    s=json.loads((OUT/'summary.json').read_text())
    assert not s['partial'] and s['city_count']==15 and s['region']=='america'
    assert {c['city']['id'] for c in s['cities']}==IDS and s['excluded_city_ids']==[27]
    assert s['parameters']['price_floor_cents']==65 and s['parameters']['entry_threshold_cents']==list(range(90,99))
    results=[]
    with ProcessPoolExecutor(max_workers=args.workers) as pool:
        jobs=[pool.submit(validate_city,i,OUT) for i in sorted(IDS)]
        for job in as_completed(jobs):results.append(job.result())
    validate_exports(s,results,output=OUT)


if __name__=='__main__':main()
