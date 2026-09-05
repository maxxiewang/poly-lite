from agents import OpenAIChatCompletionsModel

import pytest
from pydantic import ValidationError

from weather_agent.config import ApiConfig, LLMConfig, WeatherRuntimeConfig, load_config
from weather_agent.openai_analyst import OpenAIWeatherAnalyst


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

    assert isinstance(analyst.model, OpenAIChatCompletionsModel)
    assert analyst.model_name == "cc-test-model"
    assert analyst.api_mode == "chat_completions"
    assert analyst.base_url == "https://cc.example.test/v1"
    assert analyst.model_settings is not None
    assert analyst.model_settings.reasoning is not None
    assert analyst.model_settings.reasoning.effort == "low"
    assert analyst.model_settings.max_tokens == 12000
    assert config.weather.metar_hours == 12
    assert config.weather.recent_metar_analogs is True
    assert config.weather.analog_historical_taf is True
    assert config.weather.analog_metar_history_days == 10
    assert config.weather.analog_metar_candidate_limit == 5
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


def test_deepseek_config_uses_responses_and_dedicated_secret(tmp_path) -> None:
    path = tmp_path / "weather-agent.toml"
    path.write_text(
        """
[llm]
provider = "openai_compatible"
api_mode = "responses"
base_url = "https://api.deepseek.com"
api_key = "unused-other-provider-secret"
model = "deepseek-v4-pro"
reasoning_effort = "low"
max_output_tokens = 12000

[deepseek]
deepseek_api_key = "deepseek-secret"

[vision]
enabled = true
inherit_llm_connection = true
model = "deepseek-v4-flash-vision-exp"
reasoning_effort = "low"
max_output_tokens = 4096
""".strip(),
        encoding="utf-8",
    )

    config = load_config(path)
    resolved_vision = config.vision.resolve_llm(config.llm)

    assert config.llm.require_api_key() == "deepseek-secret"
    assert config.llm.api_mode == "responses"
    assert resolved_vision.model == "deepseek-v4-flash-vision-exp"
    assert resolved_vision.max_output_tokens == 4096
    assert "deepseek-secret" not in repr(config)


def test_official_text_connection_can_reuse_existing_official_vision_secret(
    tmp_path,
) -> None:
    path = tmp_path / "weather-agent.toml"
    path.write_text(
        """
[llm]
provider = "openai_compatible"
api_mode = "responses"
base_url = "https://api.deepseek.com"
api_key = "old-provider-secret"
model = "deepseek-v4-flash"

[vision]
enabled = true
inherit_llm_connection = false
provider = "openai_compatible"
api_mode = "responses"
base_url = "https://api.deepseek.com"
api_key = "official-deepseek-secret"
model = "deepseek-v4-flash-vision-exp"
""".strip(),
        encoding="utf-8",
    )

    config = load_config(path)

    assert config.llm.require_api_key() == "official-deepseek-secret"
    assert config.llm.model == "deepseek-v4-flash"
    assert "official-deepseek-secret" not in repr(config)


def test_deepseek_rejects_chat_completions_and_accepts_responses_efforts() -> None:
    with pytest.raises(ValidationError, match="require api_mode='responses'"):
        LLMConfig(
            provider="openai_compatible",
            api_mode="chat_completions",
            base_url="https://api.deepseek.com",
            model="deepseek-v4-pro",
        )

    for effort in ("none", "minimal", "low", "high", "max"):
        config = LLMConfig(
            provider="openai_compatible",
            api_mode="responses",
            base_url="https://api.deepseek.com",
            api_key="test",
            model="deepseek-v4-pro",
            reasoning_effort=effort,
        )
        analyst = OpenAIWeatherAnalyst.from_config(config)
        assert analyst.model_settings.reasoning is not None
        assert analyst.model_settings.reasoning.effort == effort


def test_deepseek_enabled_vision_requires_the_vision_model(tmp_path) -> None:
    path = tmp_path / "weather-agent.toml"
    path.write_text(
        """
[llm]
provider = "openai_compatible"
api_mode = "responses"
base_url = "https://api.deepseek.com"
api_key = "deepseek-secret"
model = "deepseek-v4-pro"

[vision]
enabled = true
inherit_llm_connection = true
model = "deepseek-v4-pro"
""".strip(),
        encoding="utf-8",
    )

    with pytest.raises(ValidationError, match="DeepSeek vision requires"):
        load_config(path)


def test_api_defaults_to_loopback_without_authentication() -> None:
    config = ApiConfig()

    assert config.host == "127.0.0.1"
    assert config.port == 8088
    assert config.max_concurrent_tasks == 2
    assert config.api_key is None


def test_weather_runtime_rejects_removed_numerical_forecast_switch() -> None:
    with pytest.raises(ValidationError, match="Extra inputs are not permitted"):
        WeatherRuntimeConfig(nwp=True)


def test_api_requires_authentication_when_binding_externally() -> None:
    with pytest.raises(ValidationError, match="api.api_key is required"):
        ApiConfig(host="0.0.0.0")

    config = ApiConfig(host="0.0.0.0", api_key="service-secret")
    assert config.api_key is not None
    assert config.api_key.get_secret_value() == "service-secret"
