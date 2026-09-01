from agents import ModelSettings
from agents.agent_output import AgentOutputSchemaBase

from weather_agent.openai_investment import (
    OpenAIInvestmentAnalyst,
    build_investment_instructions,
)


def test_investment_prompt_preserves_market_blind_forecast_and_side_aware_logic() -> None:
    instructions = build_investment_instructions()

    assert "must not alter" in instructions
    assert "Python independently recomputes" in instructions
    assert "NO thesis" in instructions
    assert "supports the" in instructions
    assert "thesis rather than invalidating it" in instructions
    assert "primary_corridor" in instructions
    assert "Recommend WATCH for every single-bucket" in instructions
    assert "HOT/COLD describes a qualitative live path tendency" in instructions
    assert "next hotter/colder market bucket" in instructions


def test_deepseek_investment_agent_preserves_model_settings() -> None:
    analyst = OpenAIInvestmentAnalyst(
        "fake-model",
        model_name="deepseek-v4-pro",
        base_url="https://api.deepseek.com",
        model_settings=ModelSettings(max_tokens=2048),
    )

    agent = analyst.build_agent()

    assert agent.model_settings.max_tokens == 2048
    assert isinstance(agent.output_type, AgentOutputSchemaBase)
