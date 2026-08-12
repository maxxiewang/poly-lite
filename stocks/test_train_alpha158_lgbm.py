import argparse
import unittest

import pandas as pd

from train_alpha158_lgbm import (
    calculate_signal_metrics,
    make_label,
    purge_segment_boundaries,
    validate_args,
)


class Alpha158TrainingTests(unittest.TestCase):
    @staticmethod
    def segment_args(**overrides):
        values = dict(
            horizon=5,
            num_boost_round=10,
            early_stopping_rounds=2,
            threads=1,
            limit_symbols=None,
            train_start="2020-01-01",
            train_end="2022-01-01",
            valid_start="2022-02-01",
            valid_end="2023-01-01",
            test_start="2024-01-01",
            test_end="2025-01-01",
            market="trainable",
            seed=42,
            allow_protocol_deviation=False,
        )
        values.update(overrides)
        return argparse.Namespace(**values)

    def test_label_respects_execution_delay_and_horizon(self):
        expressions, names = make_label(5)
        self.assertEqual(expressions, ["Ref($close, -6)/Ref($close, -1) - 1"])
        self.assertEqual(names, ["LABEL5D"])

    def test_signal_metrics_are_daily_cross_sectional(self):
        index = pd.MultiIndex.from_product(
            [["SH600001", "SH600002", "SH600003"], pd.to_datetime(["2026-01-05", "2026-01-06"])],
            names=["instrument", "datetime"],
        )
        label = pd.Series([1, 1, 2, 2, 3, 3], index=index, dtype=float)
        pred = label.copy()
        metrics, daily = calculate_signal_metrics(pred, label)
        self.assertEqual(metrics["evaluation_days"], 2)
        self.assertTrue((daily["ic"] == 1.0).all())
        self.assertTrue((daily["rank_ic"] == 1.0).all())

    def test_segments_must_not_overlap(self):
        args = self.segment_args(valid_start="2021-01-01")
        with self.assertRaises(SystemExit):
            validate_args(args)

    def test_non_h5_training_requires_diagnostic_override(self):
        with self.assertRaises(SystemExit):
            validate_args(self.segment_args(horizon=10))
        diagnostic = self.segment_args(horizon=10, allow_protocol_deviation=True)
        validate_args(diagnostic)
        self.assertTrue(diagnostic.protocol_deviations)

    def test_purge_prevents_label_from_entering_next_segment(self):
        calendar = pd.bdate_range("2022-12-01", "2023-03-31")
        segments = {
            "train": ("2022-12-01", "2022-12-30"),
            "valid": ("2023-01-02", "2023-02-28"),
            "test": ("2023-03-01", "2023-03-31"),
        }
        result = purge_segment_boundaries(segments, calendar, horizon=5)
        train_end = pd.Timestamp(result["train"][1])
        exit_index = calendar.get_loc(train_end) + 6
        self.assertLess(calendar[exit_index], pd.Timestamp(segments["valid"][0]))


if __name__ == "__main__":
    unittest.main()
