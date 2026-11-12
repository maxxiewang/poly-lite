import unittest
from audit_selected18_high_price_reversals import first_hits,fresh

class AuditTests(unittest.TestCase):
    def test_exclusive_close_and_preopen(self):
        self.assertEqual(first_hits([{'t':9,'p':.99},{'t':10,'p':.91},{'t':20,'p':.98}],10,20),{90:(10,.91),91:(10,.91)})
    def test_jump_and_first_only(self):
        hits=first_hits([{'t':12,'p':.97},{'t':11,'p':.95},{'t':13,'p':1}],0,20)
        self.assertEqual(hits[90],(11,.95));self.assertEqual(hits[96],(12,.97));self.assertEqual(hits[98],(13,1))
    def test_panel_age_and_no_future(self):
        series={'a':([10],[.9]),'b':([11],[.1])}
        self.assertFalse(fresh(series,10));self.assertTrue(fresh(series,310));self.assertFalse(fresh(series,311))

if __name__=='__main__':unittest.main()
