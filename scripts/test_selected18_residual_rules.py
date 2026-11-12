import unittest
from analyze_selected18_residual_failure_rules import predicates
class RuleBoundaryTests(unittest.TestCase):
 def test_city_local_date_not_utc(self):
  r=dict(first_observed_local='2026-04-19T23:30:00-05:00',market_date='2026-04-20',recent10_min_cents=90,history_min_price_cents=90)
  self.assertFalse(predicates(r)['same_day'])
 def test_time_window_upper_exclusive(self):
  r=dict(first_observed_local='2026-10-15T17:00:00-04:00',market_date='2026-10-15',recent10_min_cents=85,history_min_price_cents=75)
  self.assertTrue(predicates(r)['same_day']);self.assertFalse(predicates(r)['daytime_recent85'])
 def test_history_equal_boundary_passes(self):
  r=dict(first_observed_local='2026-10-15T10:00:00-04:00',market_date='2026-10-15',recent10_min_cents=85,history_min_price_cents=75)
  self.assertTrue(all(predicates(r).values()))
if __name__=='__main__':unittest.main()
