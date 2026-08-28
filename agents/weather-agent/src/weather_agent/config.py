"""TOML configuration for LLM providers and the local weather runtime."""

from __future__ import annotations

from pathlib import Path
from typing import Literal

try:
    import tomllib
except ModuleNotFoundError:  # pragma: no cover - Python 3.10 fallback
    import tomli as tomllib

from pydantic import BaseModel, ConfigDict, Field, SecretStr, model_validator


DEFAULT_CONFIG_PATH = Path("config/weather-agent.local.toml")


class LLMConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")

    provider: Literal["openai", "openai_compatible"] = "openai_compatible"
    api_mode: Literal["responses", "chat_completions"] = "chat_completions"
    base_url: str | None = None
    api_key: SecretStr | None = None
    model: str = Field(default="gpt-5.5", min_length=1)
    timeout_seconds: float = Field(default=120.0, gt=0)
    max_retries: int = Field(default=2, ge=0, le=10)
    max_turns: int = Field(default=4, ge=1, le=20)
    tracing_enabled: bool = False
    user_agent: str = Field(default="weather-agent/0.1", min_length=1)

    @model_validator(mode="after")
    def validate_compatible_endpoint(self) -> "LLMConfig":
        if self.provider == "openai_compatible" and not self.base_url:
            raise ValueError("openai_compatible provider requires llm.base_url")
        return self

    def require_api_key(self) -> str:
        if self.api_key is None or not self.api_key.get_secret_value().strip():
            raise ValueError("llm.api_key is required in the local TOML config")
        return self.api_key.get_secret_value()


class WeatherRuntimeConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")

    database: str = "weather.sqlite3"
    metar_hours: int = Field(default=18, ge=1, le=48)
    himawari: bool = True


class WeatherAgentConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")

    llm: LLMConfig
    weather: WeatherRuntimeConfig = Field(default_factory=WeatherRuntimeConfig)


def load_config(path: str | Path = DEFAULT_CONFIG_PATH) -> WeatherAgentConfig:
    config_path = Path(path)
    if not config_path.is_file():
        raise FileNotFoundError(
            f"configuration file not found: {config_path}. "
            "Copy config/weather-agent.example.toml to "
            "config/weather-agent.local.toml first."
        )
    with config_path.open("rb") as handle:
        data = tomllib.load(handle)
    return WeatherAgentConfig.model_validate(data)
