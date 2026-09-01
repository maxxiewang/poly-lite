from agents import OpenAIChatCompletionsModel

import pytest
from pydantic import ValidationError

from weather_agent.config import ApiConfig, load_config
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
reasoning_effort = "low"
max_output_tokens = 12000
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
    assert analyst.model_settings is not None
    assert analyst.model_settings.reasoning is not None
    assert analyst.model_settings.reasoning.effort == "low"
    assert analyst.model_settings.max_tokens == 12000
    assert config.weather.metar_hours == 12
    assert config.vision.enabled is False
    assert config.vision.resolve_llm(config.llm).model == "cc-test-model"
    assert "secret-test-key" not in repr(config)


def test_vision_config_can_override_the_main_llm_connection(tmp_path) -> None:
    path = tmp_path / "weather-agent.toml"
    path.write_text(
        """
[llm]
provider = "openai_compatible"
api_mode = "chat_completions"
base_url = "https://text.example.test/v1"
api_key = "text-secret"
model = "text-model"

[vision]
enabled = true
inherit_llm_connection = false
provider = "openai_compatible"
api_mode = "responses"
base_url = "https://vision.example.test/v1"
api_key = "vision-secret"
model = "vision-model"
timeout_seconds = 45
max_assets = 3
""".strip(),
        encoding="utf-8",
    )

    config = load_config(path)
    resolved = config.vision.resolve_llm(config.llm)

    assert resolved.base_url == "https://vision.example.test/v1"
    assert resolved.api_mode == "responses"
    assert resolved.model == "vision-model"
    assert resolved.require_api_key() == "vision-secret"
    assert config.vision.max_assets == 3


def test_api_defaults_to_loopback_without_authentication() -> None:
    config = ApiConfig()

    assert config.host == "127.0.0.1"
    assert config.port == 8088
    assert config.max_concurrent_tasks == 2
    assert config.api_key is None


def test_api_requires_authentication_when_binding_externally() -> None:
    with pytest.raises(ValidationError, match="api.api_key is required"):
        ApiConfig(host="0.0.0.0")

    config = ApiConfig(host="0.0.0.0", api_key="service-secret")
    assert config.api_key is not None
    assert config.api_key.get_secret_value() == "service-secret"
