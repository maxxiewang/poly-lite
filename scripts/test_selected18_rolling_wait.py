import unittest
from compare_selected18_rolling_wait import replay

def panel(overrides=None,constant=False):
    ts=list(range(0,7260,60));ps=[.8 if constant or t>=1800 else .6 for t in ts]
    ps=[.92 if t>=3600 else p for t,p in zip(ts,ps)]
    if overrides:
        for t,p in overrides.items():
            if t in ts:ps[ts.index(t)]=p
    return {'a':(ts,ps),'b':(ts,[.1]*len(ts))}
class RollingTests(unittest.TestCase):
    def test_immediate(self):
        r=replay(panel(constant=True),'a',3600,0,7200,.9)
        self.assertEqual((r['reason'],r['entry_ts']),('initial_qualified',3600))
    def test_timer_without_new_quote(self):
        s=panel();s={k:([t for t in ts if t!=5400],[p for t,p in zip(ts,ps) if t!=5400]) for k,(ts,ps) in s.items()}
        r=replay(s,'a',3600,0,7200,.9)
        self.assertEqual((r['reason'],r['entry_ts']),('rolling_window',5400))
    def test_cancel_then_recross(self):
        s=panel({t:.8 for t in range(4020,6000,60)});r=replay(s,'a',3600,0,7200,.9)
        self.assertEqual((r['reason'],r['entry_ts'],r['cancelled_waits']),('qualified_recross',6000,1))
    def test_close_exclusive(self):
        self.assertEqual(replay(panel(),'a',3600,0,5400,.9)['status'],'no_buy')
    def test_gap_unknown(self):
        s=panel();ts,ps=s['b'];s['b']=([t for t in ts if not 4200<=t<5100],[p for t,p in zip(ts,ps) if not 4200<=t<5100])
        self.assertEqual(replay(s,'a',3600,0,7200,.9)['reason'],'monitoring_panel_gap')
    def test_recross_100_consumes_day(self):
        s=panel({**{t:.8 for t in range(4020,6000,60)},6000:1})
        self.assertEqual(replay(s,'a',3600,0,7200,.9)['reason'],'recross_at_100_consumed')
    def test_simultaneous_cross_is_skipped(self):
        s=panel({t:.8 for t in range(4020,6000,60)});s['b'][1][100]=.95
        self.assertEqual(replay(s,'a',3600,0,7200,.9)['status'],'no_buy')
    def test_missing_cross(self):
        s=panel();s['a'][1][59]=.92
        self.assertEqual(replay(s,'a',3600,0,7200,.9)['reason'],'initial_cross_not_proven')
if __name__=='__main__':unittest.main()
