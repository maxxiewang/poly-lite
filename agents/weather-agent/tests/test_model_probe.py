import asyncio
from types import SimpleNamespace

from weather_agent.model_probe import TextModelCapabilityResult, probe_text_model
from weather_agent.openai_analyst import OpenAIWeatherAnalyst


def test_text_model_probe_uses_structured_sdk_output() -> None:
    observed = {}

    async def run_agent(agent, *, input, max_turns):
        observed["agent"] = agent
        observed["input"] = input
        observed["max_turns"] = max_turns
        return SimpleNamespace(
            final_output=TextModelCapabilityResult(
                capability="WEATHER_AGENT_TEXT_READY",
                strict_gt_example_is_true=True,
            )
        )

    analyst = OpenAIWeatherAnalyst(
        model="fake-model",
        stage_max_attempts=1,
        stage_retry_backoff_seconds=0,
    )
    output = asyncio.run(probe_text_model(analyst, run_agent=run_agent))

    assert output.strict_gt_example_is_true is True
    assert observed["agent"].output_type is TextModelCapabilityResult
    assert observed["max_turns"] == 1
