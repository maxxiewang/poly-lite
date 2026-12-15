"""Fixed first-signal replay. No network or order placement."""
import csv, hashlib, sys
from pathlib import Path
ROOT=Path(__file__).resolve().parent
sys.path.insert(0,str(ROOT.parent))
from baseline_b_v1.check import baseline

def read(p):
    with p.open(encoding='utf-8-sig',newline='') as f:
        return list(csv.DictReader(f))

def save(name,rows):
    with (ROOT/name).open('w',encoding='utf-8-sig',newline='') as f:
        w=csv.DictWriter(f,fieldnames=list(rows[0]))
        w.writeheader()
        w.writerows(rows)

def first(rows):
    locks={}
    for x in sorted(rows,key=lambda r:(float(r['t']),float(r['line']))):
        locks.setdefault(x['game'],x)
    return locks

def stats(label,z):
    wins=sum(int(float(x['win'])) for x in z)
    net=sum(float(x['pnl']) for x in z)
    return dict(rule=label,n=len(z),wins=wins,loss=len(z)-wins,usd=round(net,6),
                avg=round(net/len(z),6) if z else None)

def run():
    path=ROOT/'signals.csv'
    assert hashlib.sha256(path.read_text(encoding='utf-8').encode()).hexdigest()=='da1445598c6ab3ecbaa15e58d08e334672ecd4455d4a6a6199f22ebcc74a8ce1'
    pool=read(path)
    frozen=first(pool)
    assert len(pool)==len(frozen)==241
    if '--verify-source' in sys.argv:
        assert first(read(ROOT.parent/'simplified_candidates.csv'))==frozen
    old={r['game']:r for r in baseline()}
    assert old.keys()<=frozen.keys()
    audit=[]
    for g,x in frozen.items():
        assert x['valid']=='True' and x['crossed']=='False'
        assert .85<=float(x['p'])<.86 and 2<=int(x['quarter'])<=4 and float(x['left'])>=360
        assert abs(int(x['win'])/float(x['p'])-1-float(x['pnl']))<1e-9
        p=float(x['pressure'])<=4.5
        a=float(x['age'])<=30
        y=old.get(g)
        if p and a:
            assert y and all(x[k]==y[k] for k in ['id','utc','line','p'])
            kind='unchanged'
        elif y:
            assert float(y['t'])>=float(x['t'])
            kind='later_same_line' if y['id']==x['id'] else 'other_line'
        else:
            kind='neither'
        audit.append(dict(**x,pressure_ok=p,age_ok=a,keep=p and a,relation=kind,
                          B_line=y['line'] if y else '',B_utc=y['utc'] if y else '',B_pnl=y['pnl'] if y else ''))
    out=[]
    for label,field in [('pool',None),('pressure','pressure_ok'),('freshness','age_ok'),('both','keep')]:
        z=[x for x in audit if not field or x[field]]
        m=stats(label,z)
        out.append(dict(**m,removed_wins=216-m['wins'],removed_losses=25-m['loss'],delta=round(m['usd']-stats('pool',pool)['usd'],6)))
        print(out[-1])
    assert (out[0]['wins'],out[0]['loss'])==(216,25)
    for kind in ('unchanged','later_same_line','other_line','neither'):
        z=[x for x in audit if x['relation']==kind]
        print(stats(kind,z),stats('B',[old[x['game']] for x in z if x['game'] in old]))
    save('audit.csv',audit)
    save('results.csv',out)
    save('kept.csv',[frozen[x['game']] for x in audit if x['keep']])

if __name__=='__main__':
    run()
