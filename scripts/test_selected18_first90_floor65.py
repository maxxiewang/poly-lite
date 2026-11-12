import unittest
from zoneinfo import ZoneInfo
from audit_selected18_first90_floor65 import classify,sample_hour
class WindowTests(unittest.TestCase):
 def test_floor_boundary_and_unknown(self):
  self.assertEqual(classify(True,65),'pass');self.assertEqual(classify(True,64.99),'filtered');self.assertEqual(classify(False,None),'unknown')
 def test_entry_excluded_and_window_start_included(self):
  h={'a':[{'t':t,'p':.65 if t<3600 else .1} for t in range(0,3660,60)]}
  rows=sample_hour(h,'a',3600,0,ZoneInfo('UTC'))
  self.assertEqual(len(rows),60);self.assertEqual(rows[0]['sample_ts'],0);self.assertEqual(rows[-1]['sample_ts'],3540)
  self.assertTrue(all(r['target_price']==.65 and r['full_panel_fresh'] for r in rows))
 def test_target_and_full_panel_differ(self):
  h={'a':[{'t':t,'p':.7} for t in range(0,3600,60)],'b':[{'t':0,'p':.3}]}
  rows=sample_hour(h,'a',3600,0,ZoneInfo('UTC'))
  self.assertEqual(sum(r['target_fresh'] for r in rows),60);self.assertEqual(sum(r['full_panel_fresh'] for r in rows),6)
 def test_before_start_not_filled(self):
  h={'a':[{'t':t,'p':.7} for t in range(0,3600,60)]}
  rows=sample_hour(h,'a',3600,60,ZoneInfo('UTC'));self.assertFalse(rows[0]['target_fresh'])
if __name__=='__main__':unittest.main()
