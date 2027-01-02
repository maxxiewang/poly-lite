import unittest
from unittest.mock import patch
from tempfile import TemporaryDirectory
from pathlib import Path
import extend_weather_13 as ex


class Extension(unittest.TestCase):
    def test_inclusive_target(self):
        self.assertEqual(list(ex.targets({'end':'2026-12-30'},'city-')),
                         [('2026-12-31','city-december-31-2026'),('2027-01-01','city-january-1-2027')])
        self.assertEqual(list(ex.targets({'end':'2027-01-01'},'city-')),[])

    def test_closed_boundary_and_no_synthetic_points(self):
        h = {'t':[dict(timestamp=0,resolution_seconds=60,price=.8),
                  dict(timestamp=60,resolution_seconds=60,price=.9),
                  dict(timestamp=105,resolution_seconds=0,price=1)]}
        self.assertEqual(ex.normalize(h,60,1,119),{'t':[dict(t=59,p=.8)]})
        with self.assertRaises(AssertionError):
            ex.normalize(h,300,1,120)

    def test_pending_is_not_eligible(self):
        c = dict(city='城市',city_id='9',timezone='Asia/Shanghai')
        row = ex.added(c,'2027-01-01',dict(slug='pending',closed=False))
        self.assertEqual(row['status'],'pending')
        self.assertNotIn('source',row)

    def test_skip_existing(self):
        with TemporaryDirectory() as tmp, patch.object(ex,'OUT',Path(tmp)),patch.object(ex,'get') as get:
            path=Path(tmp)/'9/days/2026-12-31.json.gz'
            ex.store(path,dict(saved=True))
            before=ex.sha(path)
            ex.archive((dict(city_id='9'),'2026-12-31',{}))
            self.assertEqual(before,ex.sha(path))
            get.assert_not_called()

    def test_pagination(self):
        with patch.object(ex,'get',side_effect=[
                dict(data=[1],pagination=dict(has_more=True,next_cursor='page2')),
                dict(data=[2],pagination=dict(has_more=False))]):
            self.assertEqual(ex.prices('a',60,120,60),[1,2])

    def test_no_fallback_for_missing_minutes(self):
        with TemporaryDirectory() as tmp, patch.object(ex,'OUT',Path(tmp)), \
                patch.object(ex,'prepare',return_value=([dict(yes_token='abc',market_date='2027-01-01')],None)), \
                patch.object(ex,'metadata_error',return_value=None), patch.object(ex,'prices',return_value=[]) as prices:
            with self.assertRaisesRegex(RuntimeError,'incomplete 1-minute'):
                ex.archive((dict(city_id='9',city='Test'),'2027-01-01',
                            dict(startDate='2027-01-01T00:00:00Z',closedTime='2027-01-02T00:00:00Z')))
            self.assertEqual([c.args[-1] for c in prices.call_args_list],[60])
