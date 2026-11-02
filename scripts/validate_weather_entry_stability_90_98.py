"""Independent raw-update verification of the nine-entry stability experiment."""
import csv
import gzip
import hashlib
import json
import math
from collections import Counter, defaultdict
from pathlib import Path

from download_polymarket_temperature_city_history import parse_time

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'output/weather/qingdao_entry_stability_90_98'


def read(name):
    with (OUT / name).open() as f:
        return list(csv.DictReader(f))


def near(a, b):
    assert math.isclose(float(a), b, rel_tol=0, abs_tol=1e-9), (a,b)


def raw_metrics(payload, row):
    start = parse_time(payload['event'].get('startDate') or payload['event'].get('creationDate'))
    close = parse_time(payload['event']['closedTime'])
    token, entry = row['token'], int(row['entry_ts'])
    threshold = int(row['threshold_cents'])
    hits = [(x['t'], k, x['p']) for k,v in payload['histories'].items() for x in v
            if start <= x['t'] < close and x['p'] >= threshold / 100]
    first_time = min(x[0] for x in hits)
    hits = set(x for x in hits if x[0] == first_time)
    assert len(hits) == 1
    ts, selected, price = hits.pop()
    assert ts == entry and selected == token and price < 1
    near(row['entry_price'], price)
    winners = [m['yes_token'] for m in payload['metadata'] if m['is_winner'] == 'true']
    assert len(winners) == 1
    assert (row['final_winner'] == 'True') == (winners[0] == token)
    near(row['stake_proxy_pnl_usd'], int(winners[0] == token) / price - 1)
    # Whole-stream sweep rather than production's per-token binary searches.
    updates = sorted((x['t'], k, x['p']) for k,v in payload['histories'].items() for x in v if start <= x['t'] <= entry)
    latest, samples, cursor = {}, [], 0
    for t in [*range(entry-180*60,entry,60), entry]:
        while cursor < len(updates) and updates[cursor][0] <= t:
            when,k,p = updates[cursor]
            latest[k] = (when,p)
            cursor += 1
        valid = t >= start and len(latest) == len(payload['histories']) and all(t-when <= 300 for when,_ in latest.values())
        if t == entry:
            assert valid, 'First-trigger panel must be complete and fresh'
            break
        if not valid:
            samples.append(None)
        else:
            target = latest[token][1]
            samples.append((target,1+sum(p >= target for k,(_,p) in latest.items() if k != token)))
    result = {}
    for w in (60,120,180):
        values = samples[-w:]
        valid = [v for v in values if v is not None]
        complete = len(valid) == w
        assert (row[f'w{w}_complete'] == 'True') == complete
        assert int(row[f'w{w}_observed_minutes']) == len(valid)
        m = dict(complete=complete)
        if complete:
            prices = [v[0] for v in valid]
            m.update(min_price_cents=min(prices)*100, max_price_cents=max(prices)*100,
                     worst_rank=max(v[1] for v in valid),
                     max_pre_entry_drawdown_cents=max(a-b for i,a in enumerate(prices) for b in prices[i:])*100,
                     entry_rise_5m_cents=(price-prices[-5])*100,
                     top2_fraction=sum(v[1] <= 2 for v in valid)/w,
                     top3_fraction=sum(v[1] <= 3 for v in valid)/w,
                     above45_fraction=sum(p >= .45 for p in prices)/w)
            for k,v in m.items():
                if k != 'complete':
                    near(row[f'w{w}_{k}'],v)
        result[w] = m
    return result


def main():
    s = json.loads((OUT / 'summary.json').read_text())
    entries = s['parameters']['entry_threshold_cents']
    assert entries == list(range(90,99))
    audits = {r['market_date']: r for r in read('daily_audit.csv')}
    rows = read('entry_features.csv')
    grouped = defaultdict(list)
    for row in rows:
        grouped[row['market_date']].append(row)
    assert len(audits) == len(grouped) == s['archived_days'] == 176
    metrics = {}
    for i,(day,day_rows) in enumerate(grouped.items(),1):
        a = audits[day]
        raw = (ROOT / a['source']).read_bytes()
        assert hashlib.sha256(raw).hexdigest() == a['sha256']
        payload = json.loads(gzip.decompress(raw))
        assert sorted(int(r['threshold_cents']) for r in day_rows) == entries
        # Validate every distinct first entry. Several thresholds can share a signal.
        cached = {}
        for row in day_rows:
            if row['status'] != 'trade':
                assert row['reason'] and not row['stake_proxy_pnl_usd']
                continue
            key = (row['entry_ts'],row['token'],row['entry_price'])
            # First-trigger crossing itself is rechecked for each threshold.
            if key not in cached:
                cached[key] = raw_metrics(payload,row)
            else:
                q = int(row['threshold_cents'])
                start = parse_time(payload['event'].get('startDate') or payload['event'].get('creationDate'))
                close = parse_time(payload['event']['closedTime'])
                first = min((x['t'],k,x['p']) for k,v in payload['histories'].items() for x in v if start <= x['t'] < close and x['p'] >= q/100)
                assert first == (int(row['entry_ts']),row['token'],float(row['entry_price']))
                winner = next(m['yes_token'] for m in payload['metadata'] if m['is_winner'] == 'true')
                assert (row['final_winner'] == 'True') == (winner == row['token'])
                near(row['stake_proxy_pnl_usd'],int(winner == row['token'])/float(row['entry_price'])-1)
                for w,m in cached[key].items():
                    assert (row[f'w{w}_complete'] == 'True') == m['complete']
                    if m['complete']:
                        for k,v in m.items():
                            if k != 'complete':near(row[f'w{w}_{k}'],v)
            metrics[int(row['threshold_cents']),day] = cached[key]
        if i % 40 == 0:
            print(f'verified raw entries {i}/{len(grouped)}',flush=True)
    populations = [{day for (q,day),m in metrics.items() if q == entry and all(m[w]['complete'] for w in (60,120,180))} for entry in entries]
    common = set.intersection(*populations)
    assert common == set(s['common_dates']) and len(common) == s['common_days']
    for entry in entries:
        coverage = s['coverage_by_entry'][str(entry)]
        own = [r for r in rows if int(r['threshold_cents']) == entry]
        assert coverage['base_observable_days'] == sum(r['status'] == 'trade' for r in own)
        assert coverage['baseline_exclusions'] == dict(Counter(r['reason'] for r in own if r['status'] != 'trade'))
        assert coverage['baseline_losers_outside_common'] == sum(r['status'] == 'trade' and r['final_winner'] == 'False' and r['market_date'] not in common for r in own)
        for w in (60,120,180):
            assert coverage['coverage_by_window'][str(w)] == sum(m[w]['complete'] for (q,_),m in metrics.items() if q == entry)
        near(coverage['baseline_total_proxy_usd'],math.fsum(float(r['stake_proxy_pnl_usd']) for r in own if r['market_date'] in common))
    decisions = read('candidate_decisions.csv')
    assert len(s['grid']) == 324 and len(rows) == len(audits)*9
    assert len(decisions) == len(audits)*len(s['grid'])
    keyed = {(r['rule_id'],r['market_date']): r for r in decisions}
    assert len(keyed) == len(decisions)
    features = {(int(r['threshold_cents']),r['market_date']): r for r in rows}
    for rule in s['grid']:
        q = rule['threshold_cents']
        chosen, skipped = [], []
        for day in audits:
            row = features[q,day]
            d = keyed[rule['rule_id'],day]
            assert int(d['threshold_cents']) == q and d['filter_id'] == rule['id']
            assert (d['in_common_cohort'] == 'True') == (day in common)
            if row['status'] != 'trade':
                assert d['status'] == 'excluded' and not d['stake_proxy_pnl_usd']
                continue
            w = rule['minutes']
            if w and not metrics[q,day][w]['complete']:
                assert d['status'] == 'excluded' and d['reasons'] == 'unknown_history' and not d['stake_proxy_pnl_usd']
                continue
            m = metrics[q,day][w] if w else {}
            reasons = []
            if w:
                if rule['rank'] is not None and m['worst_rank'] > rule['rank']:reasons.append('rank_not_stable')
                if rule['floor'] is not None and m['min_price_cents']+1e-9 < rule['floor']:reasons.append('price_below_floor')
                if rule.get('max_drawdown') is not None and m['max_pre_entry_drawdown_cents'] > rule['max_drawdown']+1e-9:reasons.append('prior_price_whipsaw')
                if rule.get('max_entry_rise') is not None and m['entry_rise_5m_cents'] > rule['max_entry_rise']+1e-9:reasons.append('entry_price_surge')
            passed = not reasons
            assert d['status'] == ('buy_hold' if passed else 'skip_filter')
            assert d['reasons'] == ';'.join(reasons)
            near(d['stake_proxy_pnl_usd'],float(row['stake_proxy_pnl_usd']) if passed else 0)
            if passed:
                assert d['token'] == row['token'] and d['entry_local'] == row['entry_local'] and d['exit_local'] == row['exit_local']
                near(d['exit_price'],float(row['exit_price']))
            else:
                assert not d['exit_local'] and not d['exit_price']
            if day in common:(chosen if passed else skipped).append(row)
        total = math.fsum(float(r['stake_proxy_pnl_usd']) for r in chosen)
        near(rule['total_stake_proxy_pnl_usd'],total)
        assert rule['common_days'] == len(common)
        assert rule['trades'] == len(chosen) and rule['skipped'] == len(skipped)
        assert rule['retained_losers'] == sum(r['final_winner'] == 'False' for r in chosen)
        assert rule['avoided_losers'] == sum(r['final_winner'] == 'False' for r in skipped)
        assert rule['skipped_winners'] == sum(r['final_winner'] == 'True' for r in skipped)
        if chosen:
            near(rule['mean_trade_proxy_usd'],total/len(chosen))
            near(rule['mean_entry_price_cents'],100*math.fsum(float(r['entry_price']) for r in chosen)/len(chosen))
        else:
            assert rule['mean_trade_proxy_usd'] is None and rule['mean_entry_price_cents'] is None
        assert rule['exact_threshold_observations'] == sum(abs(100*float(r['entry_price'])-q) < 1e-9 for r in chosen)
        near(rule['mean_common_day_proxy_usd'],total/len(common))
        near(rule['saved_losing_proxy_usd'],-math.fsum(float(r['stake_proxy_pnl_usd']) for r in skipped if r['final_winner'] == 'False'))
        near(rule['forgone_winning_proxy_usd'],math.fsum(float(r['stake_proxy_pnl_usd']) for r in skipped if r['final_winner'] == 'True'))
        near(rule['delta_vs_baseline'],total-s['coverage_by_entry'][str(q)]['baseline_total_proxy_usd'])
    assert s['grid'] == sorted(s['grid'],key=lambda r:(-r['total_stake_proxy_pnl_usd'],-r['trades'],r['threshold_cents'],r['id']))
    assert s['selected_rule'] == s['grid'][0]
    selected = read('selected_daily.csv')
    assert selected == [r for r in decisions if r['rule_id'] == s['selected_rule']['rule_id']]
    assert len(selected) == s['archived_days']
    assert s['selected_own_observable_days'] == sum(r['status'] != 'excluded' for r in selected)
    assert s['selected_own_trades'] == sum(r['status'] == 'buy_hold' for r in selected)
    near(s['selected_own_total_proxy_usd'],math.fsum(float(r['stake_proxy_pnl_usd']) for r in selected if r['status'] != 'excluded'))
    featured = read('featured_grid.csv')
    assert len(featured) == 45
    assert {r['rule_id'] for r in featured} == {r['rule_id'] for r in s['grid'] if r['id'] in ('baseline','top2_60m','floor35_60m','floor45_60m','top3_floor45_120m')}
    losses = read('baseline_loss_cases.csv')
    assert losses == [r for r in rows if r['status'] == 'trade' and r['final_winner'] == 'False']
    excluded = read('excluded_dates.csv')
    assert {(int(r['threshold_cents']),r['market_date']) for r in excluded} == {
        (q,day) for q,day in features if day not in common}
    for row in excluded:
        q,day = int(row['threshold_cents']),row['market_date']
        feature = features[q,day]
        expected = (feature['reason'] if feature['status'] != 'trade' else 'incomplete_3h_history'
                    if not metrics[q,day][180]['complete'] else 'another_entry_threshold_unobservable')
        assert row['reason'] == expected
    previous = json.loads((ROOT / 'output/weather/qingdao_92_entry_stability/summary.json').read_text())
    assert s['removed_previous_92_dates'] == sorted(set(previous['common_dates'])-common)
    result = dict(passed=True,source_files_sha256_checked=len(audits),entry_feature_rows=len(metrics),
                  common_days=len(common),rules=len(s['grid']),rule_day_decisions=len(decisions),
                  method='independent raw-update sweep, first crossing and fresh panel, past features, filter decisions, fixed-stake payouts and ranking')
    (OUT / 'validation.json').write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n')
    print(json.dumps(result,ensure_ascii=False))


if __name__ == '__main__':
    main()
