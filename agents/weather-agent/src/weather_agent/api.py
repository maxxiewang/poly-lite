"""Thin asynchronous HTTP shell around the existing Weather Agent workflow."""

from __future__ import annotations

import asyncio
import secrets
from collections.abc import Awaitable, Callable
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, Header, HTTPException, Query
from fastapi.responses import JSONResponse

from weather_agent.api_tasks import (
    AutomaticEntryTaskAlreadyExistsError,
    ApiTaskStatus,
    IdempotencyConflictError,
    WeatherApiTask,
    WeatherApiTaskRepository,
    WeatherTaskSubmission,
    safe_task_error,
)
from weather_agent.config import WeatherAgentConfig
from weather_agent.models import SUPPORTED_STATIONS, TaskDecisionReport
from weather_agent.investigation import InvestigationTrace
from weather_agent.fuse_decision import (
    CityFuseDecision,
    CityFuseDecisionRequest,
    FuseDecision,
    FuseDecisionRequest,
    OpenAICityFuseDecisionAnalyst,
    OpenAIFuseDecisionAnalyst,
)


WeatherTaskRunner = Callable[
    [WeatherTaskSubmission, str], Awaitable[TaskDecisionReport]
]

FuseDecisionRunner = Callable[
    [FuseDecisionRequest], Awaitable[FuseDecision]
]

CityFuseDecisionRunner = Callable[
    [CityFuseDecisionRequest], Awaitable[CityFuseDecision]
]


class InProcessWeatherTaskWorker:
    """Bounded executor; replaceable by an external queue without changing HTTP."""

    def __init__(
        self,
        repository: WeatherApiTaskRepository,
        runner: WeatherTaskRunner,
        *,
        max_concurrent_tasks: int,
    ) -> None:
        self.repository = repository
        self.runner = runner
        self.semaphore = asyncio.Semaphore(max_concurrent_tasks)
        self.tasks: set[asyncio.Task[None]] = set()

    def schedule(self, submission: WeatherTaskSubmission, task_id: str) -> None:
        task = asyncio.create_task(
            self._execute(submission, task_id),
            name=f"weather-task:{task_id}",
        )
        self.tasks.add(task)
        task.add_done_callback(self.tasks.discard)

    async def _execute(
        self, submission: WeatherTaskSubmission, task_id: str
    ) -> None:
        async with self.semaphore:
            if not self.repository.mark_running(task_id):
                return
            try:
                report = await self.runner(submission, task_id)
                self.repository.complete(task_id, report)
            except asyncio.CancelledError:
                self.repository.fail(
                    task_id,
                    "SERVICE_SHUTDOWN",
                    "Weather Agent service stopped before task completion; submit a new request_id to retry.",
                )
                raise
            except Exception as error:
                code, message = safe_task_error(error)
                self.repository.fail(task_id, code, message)

    async def shutdown(self) -> None:
        for task in tuple(self.tasks):
            task.cancel()
        if self.tasks:
            await asyncio.gather(*tuple(self.tasks), return_exceptions=True)


def create_app(
    config: WeatherAgentConfig,
    *,
    runner: WeatherTaskRunner | None = None,
    fuse_runner: FuseDecisionRunner | None = None,
    city_fuse_runner: CityFuseDecisionRunner | None = None,
) -> FastAPI:
    repository = WeatherApiTaskRepository(config.weather.database)
    task_runner = runner or _default_runner(config)
    fuse_decision_runner = fuse_runner or _default_fuse_runner(config)
    city_fuse_decision_runner = city_fuse_runner or _default_city_fuse_runner(config)
    worker = InProcessWeatherTaskWorker(
        repository,
        task_runner,
        max_concurrent_tasks=config.api.max_concurrent_tasks,
    )

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        repository.fail_unfinished_after_restart()
        app.state.task_repository = repository
        app.state.task_worker = worker
        app.state.fuse_decision_runner = fuse_decision_runner
        app.state.city_fuse_decision_runner = city_fuse_decision_runner
        yield
        await worker.shutdown()

    app = FastAPI(
        title="Weather Agent API",
        version="2.0.0",
        lifespan=lifespan,
    )
    require_auth = _auth_dependency(config)

    @app.get("/healthz", include_in_schema=False)
    async def health() -> dict[str, str]:
        return {"status": "ok"}

    @app.post(
        "/v1/fuse/decisions",
        response_model=FuseDecision,
        dependencies=[Depends(require_auth)],
        summary="Decide exit or hold for a held NO position under a frozen weather-risk event",
    )
    async def submit_fuse_decision(request: FuseDecisionRequest) -> FuseDecision:
        return await app.state.fuse_decision_runner(request)

    @app.post(
        "/v1/fuse/city-decisions",
        response_model=CityFuseDecision,
        dependencies=[Depends(require_auth)],
        summary="Decide whether a frozen weather-risk event should stop this city's buying",
    )
    async def submit_city_fuse_decision(request: CityFuseDecisionRequest) -> CityFuseDecision:
        return await app.state.city_fuse_decision_runner(request)

    @app.post(
        "/v1/weather/tasks",
        response_model=WeatherApiTask,
        dependencies=[Depends(require_auth)],
        summary="Submit one strict airport-temperature threshold task",
    )
    async def submit_task(submission: WeatherTaskSubmission):
        if submission.model_profile == "tencent_pro" and config.tencent_pro is None:
            raise HTTPException(status_code=503, detail="Tencent Pro is not configured; configure [tencent_pro] on the server")
        try:
            task, created = repository.create_or_get(submission)
        except AutomaticEntryTaskAlreadyExistsError as error:
            raise HTTPException(
                status_code=409,
                detail={"code": "AUTOMATIC_ENTRY_TASK_ALREADY_EXISTS", "message": str(error)},
            ) from error
        except IdempotencyConflictError as error:
            raise HTTPException(
                status_code=409,
                detail={"code": "REQUEST_ID_CONFLICT", "message": str(error)},
            ) from error
        if created:
            worker.schedule(submission, task.task_id)
        return JSONResponse(
            status_code=202 if created else 200,
            content=task.model_dump(mode="json"),
        )

    @app.get(
        "/v1/weather/tasks",
        response_model=list[WeatherApiTask],
        dependencies=[Depends(require_auth)],
        summary="List recent Weather Agent tasks for operational review",
    )
    async def list_tasks(
        station: str | None = None,
        status: ApiTaskStatus | None = None,
        limit: int = Query(default=50, ge=1, le=200),
        offset: int = Query(default=0, ge=0),
    ) -> list[WeatherApiTask]:
        if station is not None and station not in SUPPORTED_STATIONS:
            raise HTTPException(
                status_code=422,
                detail={
                    "code": "UNSUPPORTED_STATION",
                    "message": f"unsupported station: {station}",
                },
            )
        return repository.list_recent(
            station=station,
            status=status,
            limit=limit,
            offset=offset,
        )

    @app.get(
        "/v1/weather/tasks/{task_id}",
        response_model=WeatherApiTask,
        dependencies=[Depends(require_auth)],
        summary="Read task status and the final weather report",
    )
    async def get_task(task_id: str) -> WeatherApiTask:
        task = repository.get(task_id)
        if task is None:
            raise HTTPException(
                status_code=404,
                detail={"code": "TASK_NOT_FOUND", "message": "Weather task not found"},
            )
        return task

    @app.get(
        "/v1/weather/tasks/{task_id}/audit",
        response_model=TaskDecisionReport,
        dependencies=[Depends(require_auth)],
        summary="Read the completed internal scientific audit",
    )
    async def get_task_audit(task_id: str) -> TaskDecisionReport:
        task = repository.get(task_id)
        if task is None:
            raise HTTPException(
                status_code=404,
                detail={"code": "TASK_NOT_FOUND", "message": "Weather task not found"},
            )
        audit = repository.get_audit(task_id)
        if audit is None:
            raise HTTPException(
                status_code=409,
                detail={
                    "code": "AUDIT_NOT_AVAILABLE",
                    "message": "Weather task has no completed scientific audit",
                },
            )
        return audit

    @app.get(
        "/v1/weather/tasks/{task_id}/failure-audit",
        response_model=InvestigationTrace,
        dependencies=[Depends(require_auth)],
        summary="Read the stage and tool trace for a failed weather task",
    )
    async def get_task_failure_audit(task_id: str) -> InvestigationTrace:
        task = repository.get(task_id)
        if task is None:
            raise HTTPException(
                status_code=404,
                detail={"code": "TASK_NOT_FOUND", "message": "Weather task not found"},
            )
        audit = repository.get_failure_audit(task_id)
        if audit is None:
            raise HTTPException(
                status_code=409,
                detail={
                    "code": "FAILURE_AUDIT_NOT_AVAILABLE",
                    "message": "Weather task has no failed scientific trace",
                },
            )
        return audit

    return app


def _auth_dependency(config: WeatherAgentConfig):
    expected = (
        config.api.api_key.get_secret_value()
        if config.api.api_key is not None
        else None
    )

    async def require_auth(authorization: str | None = Header(default=None)) -> None:
        if expected is None:
            return
        prefix = "Bearer "
        supplied = (
            authorization[len(prefix) :]
            if authorization is not None and authorization.startswith(prefix)
            else ""
        )
        if not secrets.compare_digest(supplied, expected):
            raise HTTPException(
                status_code=401,
                detail={"code": "UNAUTHORIZED", "message": "Invalid bearer token"},
                headers={"WWW-Authenticate": "Bearer"},
            )

    return require_auth


def _default_runner(config: WeatherAgentConfig) -> WeatherTaskRunner:
    # One client (and therefore one AWC request gate) is shared by every task
    # handled by this HTTP process.  Task concurrency may still overlap costly
    # analysis, but supplier traffic must not stampede a public endpoint.
    from weather_agent.aviation_weather import AviationWeatherClient

    aviation_client = AviationWeatherClient()

    async def run(
        submission: WeatherTaskSubmission, task_id: str
    ) -> TaskDecisionReport:
        # Lazy import prevents the CLI's `serve` command from creating an import cycle.
        from weather_agent.cli import _analyze

        llm = config.llm if submission.model_profile == "flash" else config.tencent_pro
        if llm is None:
            raise ValueError("Tencent Pro is not configured")
        # Vision keeps its original connection even when text analysis selects Pro.
        vision_llm = config.vision.resolve_llm(config.llm)
        vision = config.vision.model_copy(update={
            "inherit_llm_connection": False,
            **{key: value for key, value in vision_llm.model_dump().items() if key in type(config.vision).model_fields},
        })
        result = await _analyze(
            submission.station,
            config.weather.metar_hours,
            config.weather.database,
            config.weather.himawari,
            llm,
            config.weather,
            vision,
            config.vision.enabled,
            None,
            threshold_c=submission.threshold_c,
            request_id=submission.request_id,
            task_id=task_id,
            aviation_client=aviation_client,
        )
        if result.task_report is None:
            raise TypeError("scientific threshold workflow returned no task report")
        return result.task_report

    return run


def _default_fuse_runner(config: WeatherAgentConfig) -> FuseDecisionRunner:
    analyst = OpenAIFuseDecisionAnalyst.from_config(
        config.llm,
        reconnect_attempts=config.weather.fuse_reconnect_attempts,
    )
    return analyst.decide


def _default_city_fuse_runner(config: WeatherAgentConfig) -> CityFuseDecisionRunner:
    analyst = OpenAICityFuseDecisionAnalyst.from_config(
        config.llm,
        reconnect_attempts=config.weather.fuse_reconnect_attempts,
    )
    return analyst.decide
