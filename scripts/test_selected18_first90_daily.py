import unittest
from audit_selected18_first90_daily import select_first,drop_diagnostic

def r(t,price=.9,fresh='True'):
 return dict(first_observed_ts=t,price=price,panel_fresh=fresh)
class FirstTests(unittest.TestCase):
 def test_no_replacement(self):
  self.assertEqual(select_first([r(10,fresh='False'),r(20)])[0],'first_panel_incomplete_or_stale')
 def test_tie(self):self.assertEqual(select_first([r(10),r(10)])[0],'ambiguous_first_touch')
 def test_hundred(self):self.assertEqual(select_first([r(10,1),r(20)])[0],'first_at_100')
 def test_first_only(self):self.assertEqual(select_first([r(20),r(10,.92)])[1]['price'],.92)
 def test_close_excluded(self):
  self.assertEqual(drop_diagnostic({'a':([0,60],[.9,.8])},'a',0,60)['drop_status'],'no_observed_drop_complete_path')
 def test_stale_drop_unknown(self):
  s={'a':([0,400],[.9,.8]),'b':([0],[.1])}
  self.assertEqual(drop_diagnostic(s,'a',0,500)['drop_status'],'unknown_path_gaps')
 def test_drop_recovery_still_counts(self):
  s={'a':([0,60,120],[.9,.89,.95])}
  self.assertEqual(drop_diagnostic(s,'a',0,150)['drop_status'],'observed_drop')
if __name__=='__main__':unittest.main()
