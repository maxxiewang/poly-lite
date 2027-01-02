import unittest
from strict_cap_eleven import first, RULES


class CapTest(unittest.TestCase):
    def test_exact_cap_then_retrace(self):
        items = [(t,p,1,'A',60,60) for t,p in enumerate([.95,.951,.949,.80])]
        self.assertEqual(first('no_signal',items)[RULES.index((60,94))],2)
        self.assertEqual(first('no_signal',items[:2])[0],-2)
        self.assertEqual(first('panel_gap',items[:2])[0],-1)

    def test_lower_and_history(self):
        items = [(120,.80,1,'A',35,35)]
        hits = first('no_signal',items)
        self.assertEqual(hits[RULES.index((35,80))],0)
        self.assertEqual(hits[RULES.index((35,81))],-2)
        self.assertEqual(hits[RULES.index((40,80))],-1)
