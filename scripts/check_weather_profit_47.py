"""Check selected 47-city signals by direct replay, plus seven-city regression."""
from concurrent.futures import ProcessPoolExecutor
from check_seven_profit import verify
from weather_profit_47 import DEST, OUT, read
import math


def check():
    zones = {c['city']:c['timezone'] for c in read(DEST/'coverage.csv')}
    rows = read(DEST/'daily.csv')
    assert len(zones)==47 and len(rows)==len({(r['city'],r['date']) for r in rows})==10125
    old = read(OUT/'grid.csv')
    grid = read(DEST/'grid.csv')
    assert len(grid)==47*784
    for name in zones:
        sub = [r for r in grid if r['city']==name]
        assert len(sub)==len({(r['minutes'],r['floor_c'],r['entry_c']) for r in sub})==784
        baseline = [r for r in old if r['city']==name]
        if baseline:
            assert baseline==sub, name
        for scope in ('best', 'best_available'):
            sample = [r for r in rows if r['city']==name and (r['common']=='1' if scope=='best' else r['status']!='excluded')]
            hits = [r for r in sample if r['status']=='buy']
            row = next(r for r in read(DEST/'summary.csv') if r['city']==name and r['scope']==scope)
            assert int(row['days'])==len(sample) and int(row['trades'])==len(hits)
            assert int(row['losses'])==sum(int(r['win'])==0 for r in hits)
            assert float(row['total_usd'])==math.fsum(float(r['proxy_usd']) for r in hits)
    print('Grid and totals verified',flush=True)
    with ProcessPoolExecutor(6) as pool:
        list(pool.map(verify, ((r,zones[r['city']]) for r in rows), chunksize=10))
    print('Verified',len(rows),'city-days')


if __name__=='__main__':
    check()
