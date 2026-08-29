from weather_agent.openai_investment import build_investment_instructions


def test_investment_prompt_preserves_market_blind_forecast_and_side_aware_logic() -> None:
    instructions = build_investment_instructions()

    assert "must not alter" in instructions
    assert "Python independently recomputes" in instructions
    assert "NO thesis" in instructions
    assert "supports the" in instructions
    assert "thesis rather than invalidating it" in instructions
    assert "primary_corridor" in instructions
    assert "Recommend WATCH for every single-bucket" in instructions
    assert "HOT/COLD describes the path relative to baseline" in instructions
    assert "next hotter/colder market bucket" in instructions
