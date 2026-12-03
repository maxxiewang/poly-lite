"""Replay frozen entries and compare every city-day with the original exports."""
import gzip
import hashlib
import json
import math
from concurrent.futures import ProcessPoolExecutor
from zoneinfo import ZoneInfo

from consolidate_selected18_floor65 import OUT, ROOT, SOURCES, read, write_csv
from validate_asia_entry_1h_floor45 import independent_day

DEST = ROOT / 'output/weather/selected_19_with_dallas_floor65'


def replay_city(config):
    ident = int(config['city_id'])
    threshold = int(config['threshold_cents'])
    source = SOURCES[config['region']] / 'cities' / str(ident)
    summary = json.loads((source / 'summary.json').read_text())
    zone = ZoneInfo(summary['city']['timezone'])
    expected_dir = source if ident == 32 else OUT / 'cities' / str(ident)
    expected = {r['market_date']: r for r in read(expected_dir / 'selected_daily.csv')}
    rows = []
    for audit in read(source / 'daily_audit.csv'):
        day = audit['market_date']
        raw = (ROOT / audit['source']).read_bytes()
        assert hashlib.sha256(raw).hexdigest() == audit['sha256']
        payload = json.loads(gzip.decompress(raw))
        _, grid = independent_day(payload, day, zone, floor=65)
        result = grid[threshold]
        common = all(item['status'] != 'excluded' for item in grid.values())
        old = expected[day]
        assert common == (old['in_common_cohort'] == 'True')
        assert result['status'] == old['status'] and result['reason'] == old['reason'], (ident, day)
        if result['status'] == 'buy_hold':
            assert result['token'] == old['token'] and result['entry_ts'] == int(old['entry_ts'])
            assert result['entry_price'] == float(old['entry_price'])
            assert result['final_winner'] == (old['final_winner'] == 'True')
            assert math.isclose(result['stake_proxy_pnl_usd'], float(old['stake_proxy_pnl_usd']), abs_tol=1e-12)
        rows.append(dict(city_id=ident, city=summary['city']['name_cn'], market_date=day,
                         threshold_cents=threshold, in_common_cohort=common, **result))
    assert len(rows) == len(expected) == len({r['market_date'] for r in rows})
    result = dict(city=config['city'], threshold_cents=threshold, archived_days=len(rows),
                  common_days=sum(r['in_common_cohort'] for r in rows),
                  observable_days=sum(r['status'] != 'excluded' for r in rows))
    for prefix, cohort in [('common', [r for r in rows if r['in_common_cohort']]), ('observable', rows)]:
        buys = [r for r in cohort if r['status'] == 'buy_hold']
        pnl = math.fsum(r['stake_proxy_pnl_usd'] for r in buys)
        result.update({prefix+'_trades': len(buys), prefix+'_losses': sum(not r['final_winner'] for r in buys),
                       prefix+'_usd': pnl, prefix+'_mean_usd': pnl/len(buys)})
    print(config['city'], len(rows), flush=True)
    return result, rows


def main():
    configs = read(OUT / 'city_list.csv')
    configs.append(dict(city_id=32, city='达拉斯', region='america', threshold_cents=90))
    with ProcessPoolExecutor(max_workers=6) as pool:
        results = list(pool.map(replay_city, configs))
    DEST.mkdir(parents=True, exist_ok=True)
    write_csv(DEST / 'city_summary.csv', [r for r, _ in results])
    write_csv(DEST / 'selected_daily.csv', [r for _, rows in results for r in rows])


if __name__ == '__main__':
    main()
