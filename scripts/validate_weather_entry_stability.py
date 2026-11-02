"""Verify pre-entry metrics by independently sweeping raw price updates."""
import csv
import gzip
import hashlib
import json
import math
from collections import defaultdict
from pathlib import Path

from download_polymarket_temperature_city_history import parse_time

ROOT=Path(__file__).resolve().parents[1]
OUT=ROOT/'output/weather/qingdao_92_entry_stability'


def read(name):
    with (OUT/name).open() as f:
        return list(csv.DictReader(f))


def near(a,b):
    assert math.isclose(float(a),b,rel_tol=0,abs_tol=1e-9),(a,b)


def main():
    s=json.loads((OUT/'summary.json').read_text())
    audits={a['market_date']:a for a in read('daily_audit.csv')}
    rows=read('entry_features.csv')
    metrics={}
    for row in rows:
        day=row['market_date'];a=audits[day]
        raw=(ROOT/a['source']).read_bytes()
        assert hashlib.sha256(raw).hexdigest()==a['sha256']
        if row['status']!='trade':
            continue
        p=json.loads(gzip.decompress(raw))
        start=parse_time(p['event'].get('startDate') or p['event'].get('creationDate'))
        close=parse_time(p['event']['closedTime'])
        token=row['token'];entry=int(row['entry_ts'])
        first=min((x['t'],k,x['p']) for k,v in p['histories'].items() for x in v if start<=x['t']<close and x['p']>=.92)
        assert first[0]==entry and first[1]==token
        near(row['entry_price'],first[2])
        winner=next(m['yes_token'] for m in p['metadata'] if m['is_winner']=='true')
        assert (row['final_winner']=='True')==(winner==token)
        near(row['stake_proxy_pnl_usd'],int(winner==token)/first[2]-1)
        updates=sorted((x['t'],k,x['p']) for k,v in p['histories'].items() for x in v if start<=x['t']<entry)
        latest={};cursor=0;samples=[]
        for t in range(entry-180*60,entry,60):
            while cursor<len(updates) and updates[cursor][0]<=t:
                ts,k,price=updates[cursor];latest[k]=(ts,price);cursor+=1
            if t<start or len(latest)!=len(p['histories']) or any(t-ts>300 for ts,_ in latest.values()):
                samples.append(None);continue
            price=latest[token][1]
            samples.append((price,1+sum(value>=price for k,(_,value) in latest.items() if k!=token)))
        metrics[day]={}
        for w in (60,120,180):
            values=samples[-w:];valid=[v for v in values if v is not None]
            complete=len(valid)==w
            assert (row[f'w{w}_complete']=='True')==complete
            assert int(row[f'w{w}_observed_minutes'])==len(valid)
            m=dict(complete=complete)
            if complete:
                prices=[v[0] for v in valid]
                dd=max(a-b for i,a in enumerate(prices) for b in prices[i:])*100
                m.update(min_price_cents=min(prices)*100,worst_rank=max(v[1] for v in valid),
                         max_pre_entry_drawdown_cents=dd,entry_rise_5m_cents=(first[2]-prices[-5])*100)
                for key,value in m.items():
                    if key!='complete':near(row[f'w{w}_{key}'],value)
                near(row[f'w{w}_top2_fraction'],sum(v[1]<=2 for v in valid)/w)
                near(row[f'w{w}_top3_fraction'],sum(v[1]<=3 for v in valid)/w)
                near(row[f'w{w}_above45_fraction'],sum(price>=.45 for price in prices)/w)
            metrics[day][w]=m
    common={day for day,m in metrics.items() if all(m[w]['complete'] for w in (60,120,180))}
    assert common==set(s['common_dates']) and len(common)==s['common_days']
    assert len(metrics)==s['base_observable_days']
    for w in (60,120,180):
        assert sum(m[w]['complete'] for m in metrics.values())==s['coverage_by_window'][str(w)]
    assert len(rows)==s['archived_days']==176
    decisions=read('candidate_decisions.csv')
    assert len(decisions)==len(rows)*len(s['grid'])
    by_key={(r['rule_id'],r['market_date']):r for r in decisions}
    assert len(by_key)==len(decisions)
    by_day={r['market_date']:r for r in rows}
    for rule in s['grid']:
        chosen=[];skipped=[]
        for day,row in by_day.items():
            d=by_key[rule['id'],day]
            if row['status']!='trade':
                assert d['status']=='excluded' and not d['stake_proxy_pnl_usd'];continue
            w=rule['minutes']
            if w and not metrics[day][w]['complete']:
                assert d['status']=='excluded' and not d['stake_proxy_pnl_usd'];continue
            m=metrics[day][w] if w else {}
            passed=(not w or ((rule['rank'] is None or m['worst_rank']<=rule['rank'])
                    and (rule['floor'] is None or m['min_price_cents']+1e-9>=rule['floor'])
                    and (rule.get('max_drawdown') is None or m['max_pre_entry_drawdown_cents']<=rule['max_drawdown']+1e-9)
                    and (rule.get('max_entry_rise') is None or m['entry_rise_5m_cents']<=rule['max_entry_rise']+1e-9)))
            assert d['status']==('buy_hold' if passed else 'skip_filter')
            near(d['stake_proxy_pnl_usd'],float(row['stake_proxy_pnl_usd']) if passed else 0)
            if day in common:(chosen if passed else skipped).append(row)
        total=math.fsum(float(r['stake_proxy_pnl_usd']) for r in chosen)
        near(rule['total_stake_proxy_pnl_usd'],total)
        assert rule['trades']==len(chosen) and rule['skipped']==len(skipped)
        assert rule['retained_losers']==sum(r['final_winner']=='False' for r in chosen)
        assert rule['avoided_losers']==sum(r['final_winner']=='False' for r in skipped)
        assert rule['skipped_winners']==sum(r['final_winner']=='True' for r in skipped)
        if chosen:near(rule['mean_trade_proxy_usd'],total/len(chosen))
        else:assert rule['mean_trade_proxy_usd'] is None
        near(rule['mean_common_day_proxy_usd'],total/len(common))
        near(rule['saved_losing_proxy_usd'],-math.fsum(float(r['stake_proxy_pnl_usd']) for r in skipped if r['final_winner']=='False'))
        near(rule['forgone_winning_proxy_usd'],math.fsum(float(r['stake_proxy_pnl_usd']) for r in skipped if r['final_winner']=='True'))
        near(rule['delta_vs_baseline'],total-s['baseline_total_proxy_usd'])
    pnls=[r['total_stake_proxy_pnl_usd'] for r in s['grid']]
    assert pnls==sorted(pnls,reverse=True)
    assert s['selected_rule']==s['grid'][0]
    assert read('selected_daily.csv')==[r for r in decisions if r['rule_id']==s['selected_rule']['id']]
    result=dict(passed=True,source_files_sha256_checked=len(rows),entry_feature_days=len(metrics),
                common_days=len(common),rules=len(s['grid']),rule_day_decisions=len(decisions),
                method='raw update sweep before entry; worst tied ranks, price floors, volatility and decision/PnL reconciliation')
    (OUT/'validation.json').write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n')
    print(json.dumps(result,ensure_ascii=False))


if __name__=='__main__':main()
