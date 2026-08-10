import unittest

import pandas as pd

from akshare_a_share_daily import (
    build_universe,
    classify_market,
    is_st_name,
    normalise_history,
)


class UniverseTests(unittest.TestCase):
    def test_market_filter(self):
        self.assertEqual(classify_market("600519"), "sh_main")
        self.assertEqual(classify_market("002594"), "sz_main")
        self.assertEqual(classify_market("300750"), "chinext")
        self.assertIsNone(classify_market("688981"))
        self.assertIsNone(classify_market("920000"))

    def test_st_names(self):
        self.assertTrue(is_st_name("ST示例"))
        self.assertTrue(is_st_name("*ST示例"))
        self.assertTrue(is_st_name("S*ST示例"))
        self.assertFalse(is_st_name("上汽集团"))

    def test_liquidity_ranking_and_filters(self):
        spot = pd.DataFrame(
            {
                "代码": ["600001", "002001", "300001", "688001", "920001", "600002"],
                "名称": ["沪主", "深主", "创业", "科创", "北交", "*ST排除"],
                "成交额": [10, 30, 20, 100, 200, 300],
            }
        )
        result = build_universe(spot, limit=2)
        self.assertEqual(result["code"].tolist(), ["002001", "300001"])
        self.assertEqual(result["instrument"].tolist(), ["sz002001", "sz300001"])

    def test_eastmoney_volume_lots_are_converted_to_shares(self):
        raw = pd.DataFrame(
            {
                "日期": ["2026-01-05"], "开盘": [10], "最高": [11], "最低": [9],
                "收盘": [10.5], "成交量": [123], "成交额": [129150],
            }
        )
        result = normalise_history(raw, "sh600001", "eastmoney")
        self.assertEqual(result.loc[0, "volume"], 12300)
        self.assertEqual(result.loc[0, "source"], "eastmoney")

    def test_sina_volume_is_already_in_shares(self):
        raw = pd.DataFrame(
            {
                "date": ["2026-01-05"], "open": [10], "high": [11], "low": [9],
                "close": [10.5], "volume": [12300], "amount": [129150],
                "turnover": [0.01],
            }
        )
        result = normalise_history(raw, "sh600001", "sina")
        self.assertEqual(result.loc[0, "volume"], 12300)
        self.assertEqual(result.loc[0, "turnover_rate"], 1.0)
        self.assertEqual(result.loc[0, "source"], "sina")


if __name__ == "__main__":
    unittest.main()
