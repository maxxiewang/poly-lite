import argparse
import tempfile
import unittest
from pathlib import Path

import pandas as pd

from backtest_topk import load_signal, validate_args


class TopKBacktestTests(unittest.TestCase):
    @staticmethod
    def protocol_args(**overrides):
        values = dict(
            benchmark_market="trainable",
            topk=10,
            n_drop=2,
            hold_thresh=1,
            account=1_000_000,
            risk_degree=0.95,
            open_cost=0.0005,
            close_cost=0.0015,
            min_cost=5,
            limit_threshold=0.095,
            rebalance="weekly",
            limit_mode="board",
            allow_protocol_deviation=False,
        )
        values.update(overrides)
        return argparse.Namespace(**values)

    def test_load_signal_normalises_index_order(self):
        index = pd.MultiIndex.from_product(
            [["SH600001", "SH600002"], pd.to_datetime(["2026-01-05", "2026-01-06"])],
            names=["instrument", "datetime"],
        )
        frame = pd.DataFrame({"score": [1.0, 2.0, 3.0, 4.0]}, index=index)
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "pred.parquet"
            frame.to_parquet(path)
            result = load_signal(path)
        self.assertEqual(result.index.names, ["datetime", "instrument"])

    def test_n_drop_cannot_exceed_topk(self):
        args = self.protocol_args(n_drop=11)
        with self.assertRaises(SystemExit):
            validate_args(args)

    def test_top20_requires_diagnostic_override(self):
        with self.assertRaises(SystemExit):
            validate_args(self.protocol_args(topk=20))
        diagnostic = self.protocol_args(topk=20, allow_protocol_deviation=True)
        validate_args(diagnostic)
        self.assertTrue(diagnostic.protocol_deviations)


if __name__ == "__main__":
    unittest.main()
