import unittest
from tune_weather_five import first_hits, RULES


class PriceWindows(unittest.TestCase):
    def test_entire_grid(self):
        rows = [[1,.781,0,'a',60,35],[2,.95,1,'b',60,55],[3,.75,0,'a',40,35],
                [4,.8215,1,'b',60,60],[5,.8,1,'a',60,60]]
        for reason in ('no_signal','panel_gap'):
            got = first_hits(reason,rows)
            self.assertEqual(len(got),1617)
            for (w,q,cap),actual in zip(RULES,got):
                expected = -2 if reason=='no_signal' else -1
                for i,(_,p,_,_,complete,stable) in enumerate(rows):
                    if q/100<=p<=cap/100:
                        if complete<w:
                            expected = -1
                            break
                        if stable>=w:
                            expected = i
                            break
                self.assertEqual(actual,expected,(w,q,cap))

    def test_missing_day(self):
        self.assertTrue(all(first_hits('pending',[])==-1))
        self.assertTrue(all(first_hits('no_signal',[])==-2))
