import unittest
import numpy as np
from weather_entry_features import features, filters, FIELDS, order


class EntryFeatures(unittest.TestCase):
    def test_temperature_order(self):
        self.assertEqual(list(order(['32-33°F','34°F or higher','31°F or below'])),[1,2,0])
        self.assertEqual(list(order(['-1°C','-2 or below','0°C or higher'])),[1,0,2])

    def test_runner_drawdown_and_wait(self):
        meta = [dict(bucket_title=f'{i}°C',is_winner='true' if i==2 else 'false') for i in range(3)]
        x = np.full((3,125),.05)
        x[1] = .72
        x[1,100] = .86
        x[1,105] = .70
        x[1,120:]=[.95,.94,.85,.91,.95]
        x[0,105] = .25
        x[2,120] = .10
        valid = np.ones(125,bool)
        valid[123] = False
        def simulate():
            _,_,gap,values = features((meta,np.arange(125),x,x.copy(),valid),30,75)
            self.assertTrue(gap)
            return dict(zip(FIELDS,np.array(values).T))
        a = simulate()
        self.assertEqual(a['ts'].tolist(),[120,121,122])
        self.assertEqual(a['dd30'][0],16)
        self.assertEqual(a['second15'][0],5)
        self.assertEqual(a['side'].tolist(),[1,0,0])
        self.assertEqual(a['jump'][0],1)
        f = filters(a)
        self.assertEqual(np.flatnonzero(f['price','cap94'])[0],1)
        self.assertFalse(f['runner','second15<=0'][0])
        meta[2]['is_winner'],meta[1]['is_winner']='false','true'
        b = filters(simulate())
        for key in f:
            np.testing.assert_array_equal(f[key],b[key])
