import unittest
import numpy as np
from seven_profit import evaluate
from weather_47_floor65 import GRID, WINDOWS


class FixedFloor(unittest.TestCase):
    def test_boundary_and_missing_history(self):
        prices = np.full((2, 124),.1)
        prices[0,:120] = .65
        prices[0,120:] = [.75,.96,.95,.99]
        valid = np.ones(124,bool)
        valid[75] = False
        hits = dict(zip(GRID,evaluate(prices,prices,valid,120,WINDOWS,(65,),75)))
        self.assertEqual(len(hits),147)
        self.assertEqual(hits[30,75],120)
        self.assertEqual(hits[30,95],122)
        self.assertEqual(hits[45,75],-1)
        self.assertEqual(hits[45,95],122)
        self.assertEqual(hits[60,95],-1)

    def test_all_grid_points(self):
        rng = np.random.default_rng(42)
        for gap in (80,140,180):
            valid = np.ones(200,bool)
            valid[gap] = False
            price = rng.choice([.65,.75,.81,.87,.92,.95,.97],(2,200))
            low = price.copy()
            low[0,89] = .64
            res = evaluate(price,low,valid,120,WINDOWS,(65,),75)
            for (w,q),actual in zip(GRID,res):
                expected = -2
                for t in range(120,200):
                    if not valid[t]:
                        expected = -1
                        break
                    a,b = price[:,t]
                    if a==b or not q/100<=max(a,b)<=.95:
                        continue
                    if not all(valid[t-w:t]):
                        expected = -1
                        break
                    if min(low[int(b>a),t-w:t])>=.65:
                        expected = t
                        break
                self.assertEqual(actual,expected)
