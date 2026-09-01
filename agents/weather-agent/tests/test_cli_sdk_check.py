from weather_agent.cli import _output_type_name
from weather_agent.models import InvestigationFindings
from weather_agent.structured_output import compatible_agent_output_type


def test_sdk_check_names_deepseek_output_schema_objects() -> None:
    output_type = compatible_agent_output_type(
        InvestigationFindings,
        base_url="https://api.deepseek.com",
    )

    assert _output_type_name(output_type) == "InvestigationFindings"
    assert _output_type_name(InvestigationFindings) == "InvestigationFindings"
