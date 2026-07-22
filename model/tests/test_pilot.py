import unittest
from datetime import date
from zoneinfo import ZoneInfo

from nwp_metar_backtest.pilot import context_filters_pass, fisher_exact_two_sided, is_experiment_run, recovery_filters_pass


class PilotTests(unittest.TestCase):
    def test_prior_utc_day_18z_vintage_is_selected_in_east_asia(self) -> None:
        config = {"forecast_run_hour_utc": 18, "forecast_run_utc_day_offset": -1}
        self.assertTrue(
            is_experiment_run(
                "2025-07-31T18:00:00+00:00", date(2025, 8, 1), ZoneInfo("Asia/Shanghai"), config
            )
        )

    def test_same_day_or_wrong_cycle_is_rejected(self) -> None:
        config = {"forecast_run_hour_utc": 18, "forecast_run_utc_day_offset": -1}
        zone = ZoneInfo("America/Chicago")
        self.assertFalse(is_experiment_run("2025-08-02T18:00:00+00:00", date(2025, 8, 2), zone, config))
        self.assertFalse(is_experiment_run("2025-08-01T12:00:00+00:00", date(2025, 8, 2), zone, config))

    def test_legacy_local_day_vintage_remains_supported(self) -> None:
        config = {"forecast_run_hour_utc": 18, "forecast_run_local_day_offset": -1}
        self.assertTrue(
            is_experiment_run(
                "2025-08-01T18:00:00+00:00", date(2025, 8, 2), ZoneInfo("America/New_York"), config
            )
        )

    def test_recovery_filters_require_an_unrealistic_catch_up(self) -> None:
        config = {
            "minimum_target_gap_c": 2.0,
            "maximum_minutes_to_model_peak": 240,
            "maximum_observed_warming_rate_c_per_hour": 0.5,
            "minimum_recovery_rate_excess_c_per_hour": 0.35,
        }
        self.assertTrue(recovery_filters_pass(config, 2.2, 120, 0.2, 0.5))
        self.assertFalse(recovery_filters_pass(config, 1.9, 120, 0.2, 0.5))
        self.assertFalse(recovery_filters_pass(config, 2.2, 300, 0.2, 0.5))
        self.assertFalse(recovery_filters_pass(config, 2.2, 120, 0.8, 0.5))

    def test_recovery_filter_does_not_hide_the_input_rate_constraint(self) -> None:
        config = {"maximum_observed_warming_rate_c_per_hour": 0.5}
        self.assertTrue(recovery_filters_pass(config, 0.0, 0, 0.5, 0.0))
        self.assertFalse(recovery_filters_pass(config, 0.0, 0, 0.51, 0.0))

    def test_context_filters_require_the_declared_observation_conflict(self) -> None:
        self.assertTrue(context_filters_pass({}, False, False))
        self.assertFalse(context_filters_pass({"requires_observed_suppression": True}, False, True))
        self.assertFalse(context_filters_pass({"requires_model_clear_conflict": True}, True, False))
        self.assertTrue(context_filters_pass({"requires_model_clear_conflict": True}, True, True))

    def test_fisher_exact_reports_no_difference_for_equal_rates(self) -> None:
        self.assertEqual(fisher_exact_two_sided(3, 8, 3, 8), 1.0)
        self.assertLess(fisher_exact_two_sided(1, 10, 9, 10), 0.01)


if __name__ == "__main__":
    unittest.main()
