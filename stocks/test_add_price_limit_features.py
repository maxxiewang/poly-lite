import unittest

import numpy as np
import pandas as pd

from add_price_limit_features import make_limit_rate


class PriceLimitFeatureTests(unittest.TestCase):
    def test_chinext_changes_to_twenty_percent_after_reform(self):
        dates = pd.DatetimeIndex(["2020-08-21", "2020-08-24", "2026-01-05"])
        np.testing.assert_allclose(
            make_limit_rate("SZ300001", dates), [0.095, 0.195, 0.195], rtol=0, atol=1e-7
        )

    def test_main_board_remains_ten_percent(self):
        dates = pd.DatetimeIndex(["2020-08-21", "2026-01-05"])
        np.testing.assert_allclose(
            make_limit_rate("SH600001", dates), [0.095, 0.095], rtol=0, atol=1e-7
        )


if __name__ == "__main__":
    unittest.main()
