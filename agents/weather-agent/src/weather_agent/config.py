"""TOML configuration for LLM providers and the local weather runtime."""

from __future__ import annotations

from pathlib import Path
from typing import Literal

try:
    import tomllib
except ModuleNotFoundError:  # pragma: no cover - Python 3.10 fallback
    import tomli as tomllib

from pydantic import (
    AliasChoices,
    BaseModel,
    ConfigDict,
    Field,
    SecretStr,
    model_validator,
)

from weather_agent.structured_output import is_deepseek_endpoint


DEFAULT_CONFIG_PATH = Path("config/weather-agent.local.toml")


class LLMConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")

    provider: Literal["openai", "openai_compatible"] = "openai_compatible"
    api_mode: Literal["responses", "chat_completions"] = "chat_completions"
    base_url: str | None = None
    api_key: SecretStr | None = None
    model: str = Field(default="gpt-5.5", min_length=1)
    reasoning_effort: Literal[
        "none", "minimal", "low", "medium", "high", "xhigh", "max"
    ] | None = None
    max_output_tokens: int | None = Field(default=None, ge=512, le=65536)
    timeout_seconds: float = Field(default=120.0, gt=0)
    max_retries: int = Field(default=2, ge=0, le=10)
    stage_max_attempts: int = Field(default=3, ge=1, le=4)
    stage_retry_backoff_seconds: float = Field(default=1.0, ge=0, le=10)
    max_turns: int = Field(default=6, ge=1, le=20)
    tracing_enabled: bool = False
    user_agent: str = Field(default="weather-agent/0.1", min_length=1)

    @model_validator(mode="after")
    def validate_compatible_endpoint(self) -> "LLMConfig":
        if self.provider == "openai_compatible" and not self.base_url:
            raise ValueError("openai_compatible provider requires llm.base_url")
        if is_deepseek_endpoint(self.base_url):
            if self.api_mode != "responses":
                raise ValueError(
                    "DeepSeek structured outputs require api_mode='responses'; "
                    "its Chat Completions endpoint does not accept json_schema"
                )
        return self

    def require_api_key(self) -> str:
        if self.api_key is None or not self.api_key.get_secret_value().strip():
            raise ValueError("llm.api_key is required in the local TOML config")
        return self.api_key.get_secret_value()


class WeatherRuntimeConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")

    database: str = "weather.sqlite3"
    metar_hours: int = Field(default=18, ge=1, le=48)
    recent_metar_analogs: bool = True
    analog_historical_taf: bool = True
    analog_metar_history_days: int = Field(default=10, ge=2, le=30)
    analog_metar_candidate_limit: int = Field(default=5, ge=1, le=10)
    analog_metar_chunk_hours: int = Field(default=72, ge=24, le=120)
    investigation_tool_budget: int = Field(default=6, ge=0, le=12)
    workflow_stage_timeout_seconds: float = Field(default=360.0, gt=0, le=900)
    nwp_background: bool = False
    nwp_timeout_seconds: float = Field(default=75, gt=0, le=180)
    nwp_max_steps: int = Field(default=3, ge=1, le=8)
    himawari: bool = True
    himawari_region: bool = True
    himawari_region_lookback_minutes: int = Field(default=60, ge=20, le=180)
    himawari_region_zoom: int = Field(default=5, ge=3, le=7)
    himawari_region_tile_radius: int = Field(default=1, ge=0, le=2)
    himawari_region_adaptive_mosaic: bool = True
    meteosat: bool = True
    meteosat_lookback_minutes: int = Field(default=60, ge=20, le=180)
    meteosat_width: int = Field(default=800, ge=256, le=1600)
    meteosat_height: int = Field(default=600, ge=256, le=1600)
    meteosat_longitude_radius_deg: float = Field(default=4.0, gt=0, le=15)
    meteosat_latitude_radius_deg: float = Field(default=3.0, gt=0, le=10)
    goes: bool = True
    goes_lookback_minutes: int = Field(default=60, ge=20, le=180)
    goes_width: int = Field(default=800, ge=256, le=1600)
    goes_height: int = Field(default=600, ge=256, le=1600)
    goes_longitude_radius_deg: float = Field(default=4.5, gt=0, le=15)
    goes_latitude_radius_deg: float = Field(default=3.5, gt=0, le=10)
    radar: bool = True
    radar_lookback_minutes: int = Field(default=30, ge=10, le=60)
    radar_frame_count: int = Field(default=10, ge=1, le=10)
    artifact_directory: str = Field(default="weather-artifacts", min_length=1)
    # Position-fuse exit decision: bounded reconnect retries before fail-safe exit.
    fuse_reconnect_attempts: int = Field(default=2, ge=1, le=5)
    fuse_reconnect_backoff_seconds: float = Field(default=1.0, ge=0, le=10)


class ApiConfig(BaseModel):
    """Thin HTTP task shell; weather policy remains outside this layer."""

    model_config = ConfigDict(extra="forbid")

    host: str = Field(default="127.0.0.1", min_length=1)
    port: int = Field(default=8088, ge=1, le=65535)
    max_concurrent_tasks: int = Field(default=2, ge=1, le=32)
    api_key: SecretStr | None = None

    @model_validator(mode="after")
    def require_auth_for_external_bind(self) -> "ApiConfig":
        local_hosts = {"127.0.0.1", "localhost", "::1"}
        if self.host not in local_hosts and (
            self.api_key is None or not self.api_key.get_secret_value().strip()
        ):
            raise ValueError("api.api_key is required for a non-loopback host")
        return self


class VisionConfig(BaseModel):
    """Independent vision connection; fields can inherit from the analyst LLM."""

    model_config = ConfigDict(extra="forbid")

    enabled: bool = False
    inherit_llm_connection: bool = True
    provider: Literal["openai", "openai_compatible"] | None = None
    api_mode: Literal["responses", "chat_completions"] | None = None
    base_url: str | None = None
    api_key: SecretStr | None = None
    model: str | None = Field(default=None, min_length=1)
    reasoning_effort: Literal[
        "none", "minimal", "low", "medium", "high", "xhigh", "max"
    ] | None = None
    max_output_tokens: int | None = Field(default=None, ge=512, le=65536)
    timeout_seconds: float | None = Field(default=None, gt=0)
    max_retries: int | None = Field(default=None, ge=0, le=10)
    stage_max_attempts: int | None = Field(default=None, ge=1, le=4)
    stage_retry_backoff_seconds: float | None = Field(default=None, ge=0, le=10)
    tracing_enabled: bool | None = None
    user_agent: str | None = Field(default=None, min_length=1)
    max_assets: int = Field(default=5, ge=1, le=8)
    image_detail: Literal["low", "high", "auto"] = "high"

    def resolve_llm(self, inherited: LLMConfig) -> LLMConfig:
        if self.inherit_llm_connection:
            data = inherited.model_dump()
        else:
            data = {}
        for field_name in (
            "provider",
            "api_mode",
            "base_url",
            "api_key",
            "model",
            "reasoning_effort",
            "max_output_tokens",
            "timeout_seconds",
            "max_retries",
            "stage_max_attempts",
            "stage_retry_backoff_seconds",
            "tracing_enabled",
            "user_agent",
        ):
            value = getattr(self, field_name)
            if value is not None:
                data[field_name] = value
        return LLMConfig.model_validate(data)


class DeepSeekCredentials(BaseModel):
    """Optional dedicated credential block for the official DeepSeek endpoint."""

    model_config = ConfigDict(extra="forbid")

    api_key: SecretStr = Field(
        validation_alias=AliasChoices("api_key", "deepseek_api_key")
    )


class WeatherAgentConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")

    llm: LLMConfig
    tencent_pro: LLMConfig | None = None
    weather: WeatherRuntimeConfig = Field(default_factory=WeatherRuntimeConfig)
    vision: VisionConfig = Field(default_factory=VisionConfig)
    api: ApiConfig = Field(default_factory=ApiConfig)
    deepseek: DeepSeekCredentials | None = Field(
        default=None,
        validation_alias=AliasChoices("deepseek", "deepSeek"),
    )

    @model_validator(mode="after")
    def resolve_deepseek_connection(self) -> "WeatherAgentConfig":
        if is_deepseek_endpoint(self.llm.base_url) and self.deepseek is not None:
            self.llm = self.llm.model_copy(
                update={"api_key": self.deepseek.api_key}
            )
        elif (
            is_deepseek_endpoint(self.llm.base_url)
            and self.vision.enabled
            and not self.vision.inherit_llm_connection
            and is_deepseek_endpoint(self.vision.base_url)
            and self.vision.api_key is not None
        ):
            # Older local deployments kept the official DeepSeek credential on
            # the independent vision section while text used a provider-specific
            # credential. Once text is restored to DeepSeek, reuse that local
            # official credential without serialising or logging it. A dedicated
            # [deepseek] credential, when present, always wins.
            self.llm = self.llm.model_copy(
                update={"api_key": self.vision.api_key}
            )
        if self.vision.enabled:
            resolved_vision = self.vision.resolve_llm(self.llm)
            if (
                is_deepseek_endpoint(resolved_vision.base_url)
                and resolved_vision.model != "deepseek-v4-flash-vision-exp"
            ):
                raise ValueError(
                    "DeepSeek vision requires "
                    "model='deepseek-v4-flash-vision-exp'"
                )
        return self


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
