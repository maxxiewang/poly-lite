"""Offline rolling weather study. Run with Python 3.11 and numpy."""
import csv
import gzip
import hashlib
import json
import math
from collections import Counter
from concurrent.futures import ProcessPoolExecutor
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

import numpy as np

from consolidate_selected18_floor65 import ROOT, SOURCES, OUT as OLD, read
from restore_weather_price_archives import metadata_error
from download_polymarket_temperature_city_history import parse_time

OUT = ROOT/'output/weather/seven_rolling_80_95'
CITIES = {49:90, 6:90, 33:90, 29:90, 47:91, 30:93, 37:90}
WINDOWS = [0, 15, 30, 45, 60, 90, 120]
FLOORS = list(range(40, 76, 5))
RULES = [(w, f, q) for w in WINDOWS for f in (FLOORS if w else [0]) for q in range(80,96)]


def save(name, rows, out=OUT):
    with (out/name).open('w', newline='') as f:
        writer = csv.DictWriter(f, fieldnames=list(dict.fromkeys(k for r in rows for k in r)),
                                lineterminator='\n')
        writer.writeheader()
        writer.writerows(rows)


def evaluate(prices, lows, valid, offset, windows=WINDOWS, floors=FLOORS, lower=80):
    """First eligible minute per rule. -1 means unknown, -2 means observable no signal."""
    gap = np.flatnonzero(~valid[offset:])
    stop = offset + gap[0] if gap.size else len(valid)
    fallback = -1 if gap.size else -2
    best = prices.argmax(axis=0)
    top = prices.max(axis=0)
    eligible = (top >= lower/100) & (top <= .95) & ((prices == top).sum(axis=0)==1)
    idx = np.flatnonzero(eligible[offset:stop]) + offset
    if not idx.size:
        return np.full(sum(len(floors) if w else 1 for w in windows)*(96-lower), fallback)
    threshold = top[idx,None] >= np.arange(lower,96)/100
    last_gap = np.maximum.accumulate(np.where(valid, -1, np.arange(len(valid))))
    first = []
    for w in windows:
        if w:
            window = np.lib.stride_tricks.sliding_window_view(lows, w, axis=1)
            minimum = window[best[idx], idx-w].min(axis=1)
            missing = last_gap[idx-1] >= idx-w
            ok = (minimum[:,None] >= np.array(floors)/100) | missing[:,None]
        else:
            ok = np.ones((len(idx),1), bool)
            missing = np.zeros(len(idx), bool)
        # Search time in order, stopping also on an indeterminate eligible window.
        mask = threshold[:,None,:] & ok[:,:,None]
        pos = mask.argmax(axis=0)
        first.append(np.where(mask.any(axis=0), np.where(missing[pos], -1, idx[pos]), fallback).ravel())
    return np.concatenate(first)


def load_panel(a, zone):
    raw = (ROOT/a['source']).read_bytes()
    assert hashlib.sha256(raw).hexdigest() == a['sha256']
    p = json.loads(gzip.decompress(raw))
    meta, event = p['metadata'], p['event']
    start = parse_time(event.get('startDate') or event.get('creationDate'))
    close = parse_time(event.get('closedTime'))
    day = date.fromisoformat(a['market_date'])
    midnight = int(datetime.combine(day, datetime.min.time(), zone).timestamp())
    end = int(datetime.combine(day+timedelta(days=1), datetime.min.time(), zone).timestamp())
    error = metadata_error(meta) or p.get('exclusion')
    if not start or not close or close <= start:
        error = 'invalid_actual_closed_time'
    elif not error and (start >= end or close <= midnight):
        error = 'outside_target_day'
    elif not error and (p['fidelity_minutes'] != 1 or set(p['histories']) != {m['yes_token'] for m in meta}
            or any(m['market_date']!=str(day) or m['event_slug']!=event['slug']
                   or parse_time(m['event_start_utc'])!=start or parse_time(m['event_closed_utc'])!=close for m in meta)):
        error = 'metadata_mismatch'
    if error:
        return error, None
    begin = max(midnight, math.ceil(start/60)*60)
    times = np.arange(begin-7200, min(end, close), 60, dtype=np.int64)
    if len(times)<=120:
        return 'no_minute', None
    valid = np.ones(len(times), bool)
    prices = np.zeros((len(meta), len(times)))
    lows = prices.copy()
    for i, m in enumerate(meta):
        h = p['histories'][m['yes_token']]
        if not h:
            return 'empty_history', None
        t = np.array([x['t'] for x in h])
        v = np.array([x['p'] for x in h])
        assert np.all((v>=0)&(v<=1)) and np.all(t==t.astype(np.int64))
        order = t.argsort()
        t, v = t[order].astype(np.int64), v[order]
        assert not np.any((np.diff(t)==0)&(np.diff(v)!=0))
        j = t.searchsorted(times, 'right')-1
        valid &= (j>=0)&(t[j]>=start)&(times-t[j]<=300)
        prices[i] = v[j]
        lows[i] = prices[i]
        # Include every raw update within [minute, minute+60), even temporary dips.
        k = (t-times[0])//60
        keep = (k>=0)&(k<len(times))
        np.minimum.at(lows[i], k[keep], v[keep])
    return '', (meta, times, prices, lows, valid)


def day_replay(a, zone, windows=WINDOWS, floors=FLOORS, lower=80):
    size = sum(len(floors) if w else 1 for w in windows)*(96-lower)
    error, panel = load_panel(a, zone)
    if error:
        return error, np.full(size, -1), {}
    meta, times, prices, lows, valid = panel
    first = evaluate(prices, lows, valid, 120, windows, floors, lower)
    buys = {}
    for j in set(first[first>=0]):
        i = prices[:,j].argmax()
        price = float(prices[i,j])
        win = int(meta[i]['is_winner']=='true')
        buys[j] = dict(entry_local=datetime.fromtimestamp(int(times[j]), zone).isoformat(),
                       bucket=meta[i]['bucket_title'], price=price, win=win, proxy_usd=win/price-1)
    return ('panel_or_history_gap' if min(first)==-1 else ''), first, buys


def city(c):
    cid = int(c['city_id'])
    audits = read(SOURCES[c['region']]/'cities'/str(cid)/'daily_audit.csv')
    zone = ZoneInfo(c['timezone'])
    days = [day_replay(a, zone) for a in audits]
    print(c['city'], Counter(d[0] for d in days), flush=True)
    return c, audits, days


def run():
    configs = [c for c in read(OLD/'city_list.csv') if int(c['city_id']) in CITIES]
    assert len(configs)==7
    with ProcessPoolExecutor(5) as pool:
        return list(pool.map(city, configs))


def metrics(values):
    v = [float(x) for x in values if math.isfinite(float(x))]
    total = math.fsum(v)
    peak = equity = worst = streak = longest = 0
    for x in v:
        equity += x
        peak = max(peak, equity)
        worst = max(worst, peak-equity)
        streak = streak+1 if x<0 else 0
        longest = max(longest, streak)
    return dict(trades=len(v), losses=sum(x<0 for x in v), total_usd=total,
                mean_usd=total/len(v) if v else None, drawdown_usd=worst, loss_streak=longest)


def report(data, out=OUT):
    out.mkdir(parents=True, exist_ok=True)
    grid, daily, summary, coverage, pooled = [], [], [], [], []
    old = {(int(r['city_id']),r['market_date']):r for r in read(OLD/'selected_daily.csv')}
    for c, audits, days in data:
        cid, name = int(c['city_id']), c['city']
        dates = [a['market_date'] for a in audits]
        assert dates==sorted(set(dates))
        pnl = np.full((len(days),len(RULES)), np.nan)
        for i, (_, first, buys) in enumerate(days):
            for j,b in buys.items():
                pnl[i,first==j] = b['proxy_usd']
        common = np.array([not d[0] for d in days])
        count = int(common.sum())
        pooled.append(pnl[common])
        def record(j, sample):
            w,f,q = RULES[j]
            return dict(city=name, minutes=w, floor_c=f, entry_c=q, days=int(sample.sum()),
                        **metrics(pnl[sample,j]))
        ranked = sorted((record(j,common) for j in range(len(RULES))), key=lambda r:-r['total_usd'])
        grid.extend(ranked)
        winner = ranked[0]
        j = RULES.index((winner['minutes'],winner['floor_c'],winner['entry_c']))
        available = np.array([d[1][j]!=-1 for d in days])
        for label,r in [('best',winner),('best_available',record(j,available)),
                        ('no_window',next(x for x in ranked if not x['minutes'])),
                        ('entry_80_89',next(x for x in ranked if x['entry_c']<90))]:
            summary.append(dict(scope=label,**r))
        if cid in CITIES:
            baseline = RULES.index((60,65,CITIES[cid]))
            summary.append(dict(scope='rolling_baseline',**record(baseline,common)))
            paired = [i for i,d in enumerate(dates) if common[i] and old[cid,d]['status']!='excluded']
            prior = [old[cid,dates[i]] for i in paired]
            summary.append(dict(scope='original_paired', city=name, minutes=60,floor_c=65,entry_c=CITIES[cid],
                                days=len(paired), **metrics([r['stake_proxy_pnl_usd'] for r in prior if r['status']=='buy_hold'])))
            summary.append(dict(scope='best_paired',**record(j,np.array([i in paired for i in range(len(days))]))))
        coverage.append(dict(city=name, timezone=c['timezone'], start=dates[0], end=dates[-1],
                             archived=len(days), common=count, available=int(available.sum()),
                             **Counter(d[0] for d in days if d[0])))
        for a,(err,first,buys) in zip(audits,days):
            k = first[j]
            daily.append(dict(city=name, date=a['market_date'], minutes=winner['minutes'],
                              floor_c=winner['floor_c'], entry_c=winner['entry_c'], common=int(not err),
                              common_exclusion=err, status='excluded' if k==-1 else 'no_signal' if k==-2 else 'buy',
                              source=a['source'], sha256=a['sha256'], **buys.get(k,{})))
    uniform = []
    all_days = np.vstack(pooled)
    for j,(w,f,q) in enumerate(RULES):
        m = metrics(all_days[:,j])
        del m['drawdown_usd'],m['loss_streak']
        uniform.append(dict(minutes=w,floor_c=f,entry_c=q,days=len(all_days),**m))
    save('uniform.csv', sorted(uniform,key=lambda x:-x['total_usd']), out)
    save('grid.csv',grid, out)
    save('summary.csv',summary, out)
    save('daily.csv',daily, out)
    save('coverage.csv',coverage, out)


if __name__ == '__main__':
    report(run())
