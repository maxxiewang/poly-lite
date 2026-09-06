"""Offline responses for the new physical-diagnosis and reasoning contracts."""

from weather_agent.research_models import PhysicalDiagnosis, ThresholdReasoning


def diagnosis_fixture(payload):
    assert "threshold_question" not in payload
    assert "previous_state" not in payload
    assert all(item["source_group"] != "forecast_context" for item in payload["evidence"])
    return PhysicalDiagnosis(observed_evolution="Offline observed evolution fixture.",
        supporting_evidence_ids=[item["evidence_id"] for item in payload["evidence"][:1]],
        competing_explanations=["Normal variability", "Heating limitation", "Data quality"],
        stop_reason="Use the collected facts in the final scientific investigation.")


def reasoning_fixture(evidence_id="current"):
    return ThresholdReasoning(decisive_evidence_ids=[evidence_id],
        observed_process="Offline observed process, not a real forecast.",
        remaining_warming_argument="Offline threshold argument.",
        forecast_role="INCONCLUSIVE", forecast_comparison="Fixture TAF is contextual only.",
        strongest_counterargument_response="Fixture retains the competing scenario.")
