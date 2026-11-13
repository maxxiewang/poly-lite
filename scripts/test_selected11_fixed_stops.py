import unittest
from backtest_selected11_fixed_stops import stop_path
class StopTests(unittest.TestCase):
 def test_gap_down_uses_observed_price(self):
  r=stop_path([(0,.92),(60,.005)],0,120,65)
  self.assertEqual(r['stop_price'],.005)
 def test_inclusive_stop_and_exclusive_close(self):
  self.assertTrue(stop_path([(0,.92),(60,.65)],0,120,65)['stop_observed'])
  self.assertFalse(stop_path([(0,.92),(60,.65)],0,60,65)['stop_observed'])
 def test_post_stop_gap_does_not_invalidate(self):
  self.assertEqual(stop_path([(0,.92),(60,.55)],0,10000,65)['monitor_gap_seconds'],0)
 def test_gap_before_stop_is_unknown(self):
  self.assertEqual(stop_path([(0,.92),(400,.55)],0,500,65)['monitor_gap_seconds'],100)
 def test_no_stop_needs_coverage_to_close(self):
  r=stop_path([(0,.92),(60,.8)],0,500,65)
  self.assertFalse(r['stop_observed']);self.assertEqual(r['monitor_gap_seconds'],140)
 def test_thresholds_can_exit_at_different_times(self):
  pts=[(0,.92),(60,.64),(120,.54),(180,.44),(240,.34),(300,.29),(360,.24)]
  self.assertEqual([stop_path(pts,0,420,s)['exit_ts'] for s in (65,55,45,35,30,25)],[60,120,180,240,300,360])
if __name__=='__main__':unittest.main()
