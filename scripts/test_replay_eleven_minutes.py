import unittest
import numpy as np
from replay_eleven_minutes import signals, first_hits, RULES


class RollingMinuteTest(unittest.TestCase):
    def test_floor_gap_and_cap(self):
        meta = [dict(is_winner='true',bucket_title='A')]
        prices = np.full((1,123),.65)
        prices[0,120:] = [.951,.95,.80]
        lows = prices.copy()
        valid = np.ones(123,bool)
        def hit(w,cap):
            reason,entries = signals((meta,np.arange(123),prices,lows,valid))
            h = first_hits(reason,entries)[RULES.index((w,75,cap))]
            return entries[h][0] if h>=0 else h
        self.assertEqual(hit(60,95),121)
        self.assertEqual(hit(60,94),122)
        lows[0,90] = .649
        self.assertEqual(hit(30,95),121)
        self.assertEqual(hit(35,95),-2)
        valid[90] = False
        self.assertEqual(hit(35,95),-1)
        valid[122] = False
        self.assertEqual(hit(30,95),121)
        self.assertEqual(hit(30,94),-1)
