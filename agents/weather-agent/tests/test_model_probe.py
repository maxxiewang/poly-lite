import asyncio
from types import SimpleNamespace

from agents import ModelSettings
from agents.agent_output import AgentOutputSchemaBase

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
        base_url="https://api.deepseek.com",
        model_settings=ModelSettings(max_tokens=512),
        stage_max_attempts=1,
        stage_retry_backoff_seconds=0,
    )
    output = asyncio.run(probe_text_model(analyst, run_agent=run_agent))

    assert output.strict_gt_example_is_true is True
    assert isinstance(observed["agent"].output_type, AgentOutputSchemaBase)
    assert observed["agent"].model_settings.max_tokens == 512
    assert observed["max_turns"] == 1
