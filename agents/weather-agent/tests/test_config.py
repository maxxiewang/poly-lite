from agents import OpenAIChatCompletionsModel

from weather_agent.config import load_config
from weather_agent.openai_analyst import OpenAIWeatherAnalyst
from weather_agent.profiles import StationProfileRepository


def test_toml_config_builds_compatible_sdk_model_without_api_call(tmp_path) -> None:
    path = tmp_path / "weather-agent.toml"
    path.write_text(
        """
[llm]
provider = "openai_compatible"
api_mode = "chat_completions"
base_url = "https://cc.example.test/v1"
api_key = "secret-test-key"
model = "cc-test-model"
tracing_enabled = false

[weather]
database = "test.sqlite3"
metar_hours = 12
himawari = false
""".strip(),
        encoding="utf-8",
    )

    config = load_config(path)
    analyst = OpenAIWeatherAnalyst.from_config(config.llm)
    agent = analyst.build_agent(StationProfileRepository().load("ZBAA"))

    assert isinstance(agent.model, OpenAIChatCompletionsModel)
    assert analyst.model_name == "cc-test-model"
    assert analyst.api_mode == "chat_completions"
    assert analyst.base_url == "https://cc.example.test/v1"
    assert config.weather.metar_hours == 12
    assert "secret-test-key" not in repr(config)
