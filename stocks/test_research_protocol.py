import argparse
import unittest

from evaluate_strategy import evaluate
from research_protocol import PROTOCOL, protocol_deviations


def fold(excess=0.12, sharpe=1.2, drawdown=-0.18, turnover=0.08, compliant=True):
    return {
        "excess": {"annualized_return": excess},
        "absolute": {
            "annualized_return": 0.20,
            "information_ratio": sharpe,
            "max_drawdown": drawdown,
        },
        "average_daily_turnover_rate": turnover,
        "research_protocol": {"compliant": compliant},
    }


def signal(rank_ic=0.05, rank_icir=0.6, compliant=True):
    return {
        "rank_ic": rank_ic,
        "rank_icir": rank_icir,
        "research_protocol": {"compliant": compliant},
    }


class ResearchProtocolTests(unittest.TestCase):
    def test_weights_total_100_and_top10_is_production(self):
        self.assertEqual(sum(PROTOCOL["scorecard"]["weights"].values()), 100)
        self.assertEqual(PROTOCOL["production_portfolio"]["topk"], 10)
        self.assertTrue(PROTOCOL["universe"]["exclude_st_always"])

    def test_deviation_is_explicit(self):
        differences = protocol_deviations({"topk": 20}, {"topk": 10})
        self.assertEqual(differences, ["topk: expected 10, got 20"])

    def test_good_candidate_can_promote(self):
        signals = [signal()] * 3
        candidate = [fold(excess=0.18)] * 3
        baseline = [fold(excess=0.10)] * 3
        result = evaluate(signals, candidate, baseline)
        self.assertEqual(result["decision"], "promote")

    def test_one_backtest_is_not_enough_to_promote(self):
        result = evaluate([signal()], [fold()], [fold(excess=0.05)])
        self.assertFalse(result["hard_gates"]["enough_walk_forward_folds"])
        self.assertFalse(result["promotion_allowed"])

    def test_noncompliant_top20_style_result_is_rejected(self):
        result = evaluate(
            [signal()] * 3,
            [fold(compliant=False)] * 3,
            [fold(excess=0.05)] * 3,
        )
        self.assertEqual(result["decision"], "reject")

    def test_initial_baseline_can_be_established_without_self_comparison(self):
        result = evaluate([signal()] * 3, [fold(excess=0.18)] * 3, [], role="baseline")
        self.assertEqual(result["decision"], "baseline_established")
        self.assertFalse(result["promotion_allowed"])


if __name__ == "__main__":
    unittest.main()
