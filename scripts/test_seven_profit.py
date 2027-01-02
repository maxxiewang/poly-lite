import unittest
import numpy as np
from seven_profit import evaluate, RULES, metrics


class RollingRules(unittest.TestCase):
    def test_grid(self):
        self.assertEqual(len(set(RULES)), 784)
        rng = np.random.default_rng(17)
        for gap in (None, 117, 165):
            prices = rng.choice([.4,.64,.65,.72,.80,.82,.9,.95,.99], size=(2,210))
            lows = prices.copy()
            lows[0,119] = .2
            valid = np.ones(210,bool)
            if gap:
                valid[gap]=False
            vector = evaluate(prices,lows,valid,120)
            for j,(w,f,q) in enumerate(RULES):
                expect = -2
                for t in range(120,210):
                    if not valid[t]:
                        expect = -1
                        break
                    a,b = prices[:,t]
                    if a==b or not q/100<=max(a,b)<=.95:
                        continue
                    if not valid[t-w:t].all():
                        expect = -1
                        break
                    if all(x>=f/100 for x in lows[int(b>a),t-w:t]):
                        expect = t
                        break
                self.assertEqual(vector[j],expect,(w,f,q,gap))

    def test_reenter_and_raw_dip(self):
        p = np.full((1,140),.65)
        p[0,120:123] = [.96,.95,.8]
        low = p.copy()
        low[0,106]=.64
        result = evaluate(p,low,np.ones(140,bool),120)
        self.assertEqual(result[RULES.index((0,0,95))],121)
        self.assertEqual(result[RULES.index((15,65,80))],122)
        self.assertEqual(result[RULES.index((15,65,81))],-2)

    def test_drawdown(self):
        m = metrics([.2,-1,np.nan,-1,.25,-1])
        self.assertEqual(m['loss_streak'],2)
        self.assertAlmostEqual(m['drawdown_usd'],2.75)
