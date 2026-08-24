"use client";

import {
  type MouseEvent as ReactMouseEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  Beaker,
  Braces,
  Check,
  Copy,
  ExternalLink,
  Play,
  RefreshCw,
  X,
} from "lucide-react";

import type { City } from "@/app/weatherlist/types";
import type { NwpPanelData } from "@/app/weather-analysis/components/NwpAnalysisPanel";
import type {
  WeatherMarketDecisionResult,
  WeatherMarketLine,
} from "@/services/weather-analysis/weather-market-decision-types";

type MetarInput = {
  raw_text: string;
  observed_at_utc?: string;
  observed_at_local?: string;
  temp_c?: number | null;
  dewpoint_c?: number | null;
};
type TafInput = { raw_text: string };
type ModelKey =
  "deepseek" | "gemini" | "gpt_56_sol" | "claude_opus_46_high" | "grok_45";
type PromptKey = "investment_v2" | "investment_v3" | "investment_v4" | "investment_v5";

type ExperimentRun = {
  runKey: string;
  modelKey: ModelKey;
  modelLabel: string;
  promptKey: PromptKey;
  promptLabel: string;
  result: WeatherMarketDecisionResult;
  rawResponse: string | null;
  requestJson: string;
  messagesJson: string;
  status: "success" | "error" | "skipped";
  error: string | null;
};

type Experiment = {
  runGroup: string;
  createdAt: string;
  snapshot: Record<string, unknown>;
  runs: ExperimentRun[];
};

type ExperimentJob = {
  id: string;
  status: "queued" | "running" | "completed" | "failed";
  error: string | null;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  result?: Experiment | null;
};

type HistoryItem = {
  id: number;
  runGroup: string | null;
  createdAt: string;
  modelName: string | null;
  provider: string | null;
  templateKey: string;
  templateVersion: string;
  templateVariant: string | null;
  status: "success" | "error" | "skipped";
};

type HistoryDetail = HistoryItem & {
  requestJson: string;
  messagesJson: string;
  responseText: string | null;
  parsedJson: string | null;
  error: string | null;
};

function parseJson<T>(value: string | null, fallback: T): T {
  if (!value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

class NonJsonApiResponseError extends Error {
  constructor(
    readonly status: number,
    readonly contentType: string,
    readonly rawResponse: string,
  ) {
    super(
      `接口返回非 JSON（HTTP ${status}，${contentType || "未知 Content-Type"}）。原始响应已打开，可复制排查。`,
    );
    this.name = "NonJsonApiResponseError";
  }
}

async function readApiJson<T>(response: Response): Promise<T> {
  const rawResponse = await response.text();
  try {
    return JSON.parse(rawResponse) as T;
  } catch {
    throw new NonJsonApiResponseError(
      response.status,
      response.headers.get("content-type") || "",
      rawResponse,
    );
  }
}

function experimentFromHistory(item: HistoryDetail): Experiment {
  const messages = parseJson<Array<{ role?: string; content?: string }>>(
    item.messagesJson,
    [],
  );
  const userContent = messages.find(
    (message) => message.role === "user",
  )?.content;
  const snapshot = parseJson<Record<string, unknown>>(userContent ?? null, {});
  const result = parseJson<WeatherMarketDecisionResult | null>(
    item.parsedJson,
    null,
  );
  const fallback: WeatherMarketDecisionResult = {
    analysis: {
      weatherSummary: "",
      expectedPeakRangeC: [null, null],
      likelyBuckets: [],
      marketSummary: "",
      keyEvidence: [],
      risks: [],
    },
    investmentCase: {
      opportunityClass: "NONE",
      thesisType: "NONE",
      bucket: "",
      side: null,
      estimatedProbabilityRangePct: [null, null],
      executablePriceCents: null,
      edgeRangePct: [null, null],
      whyNow: "",
      catalyst: "",
      invalidation: "",
    },
    decision: {
      action: "NO_TRADE",
      confidence: "low",
      summary: item.error || "该历史记录没有可解析的决策结果。",
      recheckWhen: "",
    },
    trade: null,
    analyzedAt: item.createdAt,
    modelName: item.modelName || "--",
    source: "fallback",
    inputCounts: { metar: 0, taf: 0, nwp: 0, market: 0 },
  };
  return {
    runGroup: item.runGroup || `history-${item.id}`,
    createdAt: item.createdAt,
    snapshot,
    runs: [
      {
        runKey: `history:${item.id}`,
        modelKey: "deepseek",
        modelLabel: item.modelName || item.provider || "--",
        promptKey: "investment_v2",
        promptLabel: `${item.templateKey} · ${item.templateVersion}`,
        result: result || fallback,
        rawResponse: item.responseText,
        requestJson: item.requestJson,
        messagesJson: item.messagesJson,
        status: item.status,
        error: item.error,
      },
    ],
  };
}

function actionLabel(
  action: WeatherMarketDecisionResult["decision"]["action"],
) {
  return action === "TRADE" ? "交易" : action === "WATCH" ? "观察" : "不交易";
}

function actionClass(
  action: WeatherMarketDecisionResult["decision"]["action"],
) {
  return action === "TRADE"
    ? "border-emerald-200 bg-emerald-50 text-emerald-700"
    : action === "WATCH"
      ? "border-amber-200 bg-amber-50 text-amber-700"
      : "border-slate-200 bg-slate-100 text-slate-600";
}

function normalizeEmbeddedJson(value: unknown): unknown {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (
      (trimmed.startsWith("{") && trimmed.endsWith("}")) ||
      (trimmed.startsWith("[") && trimmed.endsWith("]"))
    ) {
      try {
        return normalizeEmbeddedJson(JSON.parse(trimmed));
      } catch {
        return value;
      }
    }
    return value;
  }
  if (Array.isArray(value)) return value.map(normalizeEmbeddedJson);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        normalizeEmbeddedJson(item),
      ]),
    );
  return value;
}

function formattedJson(value: string) {
  try {
    return JSON.stringify(normalizeEmbeddedJson(JSON.parse(value)), null, 2);
  } catch {
    return value;
  }
}

export function WeatherDecisionExperimentFeature({
  city,
  metarRows,
  tafRows,
  nwpData,
  marketLines,
  polymarketHref,
  layout = "desktop",
}: {
  city: City;
  metarRows: MetarInput[];
  tafRows: TafInput[];
  nwpData: NwpPanelData | null;
  marketLines: WeatherMarketLine[];
  polymarketHref?: string;
  layout?: "desktop" | "mobile";
}) {
  const isMobileLayout = layout === "mobile";
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [jobRefreshing, setJobRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [experiment, setExperiment] = useState<Experiment | null>(null);
  const [job, setJob] = useState<ExperimentJob | null>(null);
  const [models, setModels] = useState<Record<ModelKey, boolean>>({
    deepseek: false,
    gemini: false,
    gpt_56_sol: false,
    claude_opus_46_high: false,
    grok_45: false,
  });
  // Prompt 是实验变量，不预选，避免误把旧版本带入新的赛马批次。
  const [prompts, setPrompts] = useState<Record<PromptKey, boolean>>({
    investment_v2: false,
    investment_v3: false,
    investment_v4: false,
    investment_v5: false,
  });
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [selectedHistoryId, setSelectedHistoryId] = useState<number | null>(
    null,
  );
  const [view, setView] = useState<{ title: string; content: string } | null>(
    null,
  );
  const [copied, setCopied] = useState(false);
  const [position, setPosition] = useState({ x: 120, y: 70 });
  const dragRef = useRef<{
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  } | null>(null);

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true);
    try {
      const response = await fetch(
        `/api/weather-analysis/decision-experiment/history?cityId=${city.id}&limit=100`,
      );
      const payload = await readApiJson<{
        success: boolean;
        items?: HistoryItem[];
      }>(response);
      if (response.ok && payload.success) setHistory(payload.items ?? []);
    } catch (historyError) {
      if (historyError instanceof NonJsonApiResponseError)
        setView({
          title: `历史接口 · 非 JSON 响应（HTTP ${historyError.status}）`,
          content: historyError.rawResponse,
        });
    } finally {
      setHistoryLoading(false);
    }
  }, [city.id]);

  async function selectHistory(id: number | null) {
    setSelectedHistoryId(id);
    if (id === null) return;
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(
        `/api/weather-analysis/decision-experiment/history/${id}`,
      );
      const payload = await readApiJson<{
        success: boolean;
        item?: HistoryDetail;
        error?: string;
        detail?: string;
      }>(response);
      if (!response.ok || !payload.success || !payload.item)
        throw new Error(payload.detail || payload.error || "读取历史版本失败");
      setExperiment(experimentFromHistory(payload.item));
    } catch (historyError) {
      if (historyError instanceof NonJsonApiResponseError)
        setView({
          title: `历史详情接口 · 非 JSON 响应（HTTP ${historyError.status}）`,
          content: historyError.rawResponse,
        });
      setError(
        historyError instanceof Error
          ? historyError.message
          : "读取历史版本失败",
      );
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (open) void loadHistory();
  }, [open, loadHistory]);

  async function refreshJob() {
    const jobId = job?.id;
    if (!jobId || jobRefreshing) return;
    setJobRefreshing(true);
    setError(null);
    try {
      const response = await fetch(
        `/api/weather-analysis/decision-experiment/jobs/${jobId}`,
      );
      const payload = await readApiJson<{
        success: boolean;
        job?: ExperimentJob;
        error?: string;
        detail?: string;
      }>(response);
      if (!response.ok || !payload.success || !payload.job)
        throw new Error(
          payload.detail || payload.error || "读取任务状态失败",
        );
      setJob(payload.job);
      if (payload.job.status === "completed" && payload.job.result) {
        setExperiment(payload.job.result);
        setSelectedHistoryId(null);
        void loadHistory();
      }
      if (payload.job.status === "failed") {
        setError(payload.job.error || "实验任务失败");
      }
    } catch (refreshError) {
      if (refreshError instanceof NonJsonApiResponseError)
        setView({
          title: `任务状态接口 · 非 JSON 响应（HTTP ${refreshError.status}）`,
          content: refreshError.rawResponse,
        });
      setError(
        refreshError instanceof Error ? refreshError.message : "读取任务状态失败",
      );
    } finally {
      setJobRefreshing(false);
    }
  }

  function startDrag(event: ReactMouseEvent<HTMLDivElement>) {
    if (isMobileLayout) return;
    if (event.button !== 0) return;
    dragRef.current = {
      startX: event.clientX,
      startY: event.clientY,
      originX: position.x,
      originY: position.y,
    };
    const onMove = (move: MouseEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      setPosition({
        x: Math.max(8, drag.originX + move.clientX - drag.startX),
        y: Math.max(8, drag.originY + move.clientY - drag.startY),
      });
    };
    const onUp = () => {
      dragRef.current = null;
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }

  async function runExperiment() {
    const modelKeys = (Object.keys(models) as ModelKey[]).filter(
      (key) => models[key],
    );
    const promptKeys = (Object.keys(prompts) as PromptKey[]).filter(
      (key) => prompts[key],
    );
    if (!modelKeys.length || !promptKeys.length || loading) return;
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(
        "/api/weather-analysis/decision-experiment",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            cityId: city.id,
            modelKeys,
            promptKeys,
            metarRaw: metarRows.map((row) => row.raw_text),
            metarData: metarRows.map((row) => ({
              rawText: row.raw_text,
              observedAtUtc: row.observed_at_utc ?? null,
              observedAtLocal: row.observed_at_local ?? null,
              temperatureC: row.temp_c ?? null,
              dewpointC: row.dewpoint_c ?? null,
            })),
            tafRaw: tafRows.map((row) => row.raw_text),
            nwpData: (nwpData?.models ?? []).map((model) => ({
              label: model.modelLabel,
              freshness: model.freshness.status,
              hourly: model.hourly
                .filter(
                  (point) =>
                    !nwpData?.localDate ||
                    point.time.startsWith(nwpData.localDate),
                )
                .map((point) => ({
                  localTime: point.time,
                  temperatureC: point.temperature_2m,
                  cloudCoverPct: point.cloud_cover ?? null,
                  precipitationMm: point.precipitation ?? null,
                  relativeHumidityPct: point.relative_humidity_2m ?? null,
                  dewPointC: point.dew_point_2m ?? null,
                  windSpeedKph: point.wind_speed_10m ?? null,
                  windDirectionDeg: point.wind_direction_10m ?? null,
                  windGustKph: point.wind_gusts_10m ?? null,
                  pressureMslHpa: point.pressure_msl ?? null,
                })),
            })),
            marketLines,
          }),
        },
      );
      const payload = await readApiJson<{
        success: boolean;
        job?: ExperimentJob;
        error?: string;
        detail?: string;
      }>(response);
      if (!response.ok || !payload.success || !payload.job)
        throw new Error(payload.detail || payload.error || "创建实验任务失败");
      setJob(payload.job);
      setSelectedHistoryId(null);
    } catch (runError) {
      if (runError instanceof NonJsonApiResponseError)
        setView({
          title: `决策实验接口 · 非 JSON 响应（HTTP ${runError.status}）`,
          content: runError.rawResponse,
        });
      setError(runError instanceof Error ? runError.message : "实验运行失败");
    } finally {
      setLoading(false);
    }
  }

  async function copy(content: string) {
    await navigator.clipboard.writeText(content);
    setCopied(true);
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex h-8 items-center gap-1.5 rounded border border-indigo-200 px-2.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-50"
        title="运行多模型、多 Prompt 决策实验"
      >
        <Beaker size={15} />
        决策实验
      </button>
      {open ? (
        <div className="fixed inset-0 z-[130] bg-slate-950/30">
          <div
            className={`fixed overflow-hidden border border-slate-200 bg-white shadow-2xl ${isMobileLayout ? "inset-0 h-[100dvh] w-full border-0" : "w-[min(1060px,calc(100vw-32px))] rounded-xl"}`}
            style={isMobileLayout ? undefined : { left: position.x, top: position.y }}
          >
            <div
              onMouseDown={isMobileLayout ? undefined : startDrag}
              className={`flex items-center justify-between border-b border-slate-200 bg-gradient-to-r from-slate-50 to-white px-4 py-3 ${isMobileLayout ? "" : "cursor-move"}`}
            >
              <div className="flex items-center gap-2 text-base font-bold text-slate-950">
                <span className="rounded-md bg-indigo-100 p-1.5 text-indigo-700">
                  <Beaker size={16} />
                </span>
                机场天气决策实验
                {polymarketHref ? (
                  <a
                    href={polymarketHref}
                    target="_blank"
                    rel="noreferrer"
                    onMouseDown={(event) => event.stopPropagation()}
                    className="inline-flex rounded p-1 text-slate-400 hover:bg-white hover:text-rose-600"
                    title="打开 Polymarket"
                  >
                    <ExternalLink size={15} />
                  </a>
                ) : null}
                {job &&
                (job.status === "queued" || job.status === "running") ? (
                  <>
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-100 px-2 py-1 text-[11px] font-semibold normal-case tracking-normal text-indigo-700">
                      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-indigo-500" />
                      {job.status === "queued" ? "排队中" : "分析中"}
                    </span>
                    <button
                      type="button"
                      onMouseDown={(event) => event.stopPropagation()}
                      onClick={() => void refreshJob()}
                      disabled={jobRefreshing}
                      className="inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-white px-2 py-1 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-50 disabled:opacity-50"
                      title="手动刷新实验任务状态"
                    >
                      <RefreshCw size={12} className={jobRefreshing ? "animate-spin" : ""} />
                      刷新状态
                    </button>
                  </>
                ) : null}
              </div>
              <button
                type="button"
                onMouseDown={(event) => event.stopPropagation()}
                onClick={() => setOpen(false)}
                className="rounded-md border border-transparent p-1.5 text-slate-500 hover:border-slate-200 hover:bg-white"
              >
                <X size={18} />
              </button>
            </div>
            <div className={`space-y-3 overflow-auto p-4 text-sm ${isMobileLayout ? "h-[calc(100dvh-57px)] pb-8" : "max-h-[78vh]"}`}>
              <section className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="mr-1 text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Prompt 版本
                    </span>
                    {(
                      [
                        ["investment_v2", "投资筛选 v2"],
                        ["investment_v3", "路径验证 v3"],
                        ["investment_v4", "升温链 v4"],
                        ["investment_v5", "双锚研究 v5"],
                      ] as const
                    ).map(([key, label]) => (
                      <label
                        key={key}
                        className={`inline-flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${prompts[key] ? "border-indigo-300 bg-indigo-50 text-indigo-800" : "border-slate-200 bg-white text-slate-600 hover:border-slate-300"}`}
                      >
                        <input
                          className="accent-indigo-600"
                          type="checkbox"
                          checked={prompts[key]}
                          onChange={(event) =>
                            setPrompts((current) => ({
                              ...current,
                              [key]: event.target.checked,
                            }))
                          }
                        />
                        {label}
                      </label>
                    ))}
                  </div>
                  <div className="hidden h-6 w-px bg-slate-200 lg:block" />
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="mr-1 text-xs font-semibold uppercase tracking-wide text-slate-500">
                      模型
                    </span>
                    {(
                      [
                        ["deepseek", "DeepSeek V4 Pro"],
                        ["gemini", "Gemini 3.1 Pro Preview"],
                        ["gpt_56_sol", "GPT-5.6 Sol"],
                        ["claude_opus_46_high", "Claude Opus 5"],
                        ["grok_45", "Grok 4.5"],
                      ] as const
                    ).map(([key, label]) => (
                      <label
                        key={key}
                        className={`inline-flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${models[key] ? "border-indigo-300 bg-indigo-50 text-indigo-800" : "border-slate-200 bg-white text-slate-600 hover:border-slate-300"}`}
                      >
                        <input
                          className="accent-indigo-600"
                          type="checkbox"
                          checked={models[key]}
                          onChange={(event) =>
                            setModels((current) => ({
                              ...current,
                              [key]: event.target.checked,
                            }))
                          }
                        />
                        {label}
                      </label>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => void runExperiment()}
                    disabled={
                      loading ||
                      job?.status === "queued" ||
                      job?.status === "running" ||
                      !Object.values(models).some(Boolean) ||
                      !Object.values(prompts).some(Boolean)
                    }
                    className={`${isMobileLayout ? "w-full" : "ml-auto"} inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50`}
                  >
                    <Play size={14} />
                    {loading
                      ? "创建任务中"
                      : job?.status === "queued" || job?.status === "running"
                        ? "任务运行中"
                        : "运行实验"}
                  </button>
                </div>
              </section>
              <section className="rounded-xl border border-slate-200 bg-white p-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                  <div className="shrink-0">
                    <div className="text-sm font-semibold text-slate-800">
                      历史版本
                    </div>
                    <div className="mt-0.5 text-xs text-slate-500">
                      每一项都是已持久化的一问一答
                    </div>
                  </div>
                  <select
                    value={selectedHistoryId ?? ""}
                    onChange={(event) =>
                      void selectHistory(
                        event.target.value ? Number(event.target.value) : null,
                      )
                    }
                    disabled={loading || historyLoading}
                    className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700 outline-none focus:border-indigo-400"
                  >
                    <option value="">当前实验结果</option>
                    {history.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.createdAt} ·{" "}
                        {item.modelName || item.provider || "--"} ·{" "}
                        {item.templateVariant ||
                          `${item.templateKey} ${item.templateVersion}`}{" "}
                        · {item.status}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => void loadHistory()}
                    disabled={historyLoading || loading}
                    className="shrink-0 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                  >
                    {historyLoading ? "读取中" : "刷新历史"}
                  </button>
                </div>
              </section>
              {error ? (
                <div className="rounded bg-rose-50 p-3 text-rose-700">
                  {error}
                </div>
              ) : null}
              {experiment ? (
                <>
                  <div className="flex flex-col gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-500 sm:flex-row sm:items-center sm:justify-between">
                    <span className="truncate">
                      实验批次：{experiment.runGroup} · {experiment.createdAt}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setView({
                          title: "本次实验 · 原始输入",
                          content: JSON.stringify(experiment.snapshot, null, 2),
                        })
                      }
                      className="inline-flex shrink-0 items-center gap-1 font-medium text-indigo-700 hover:text-indigo-800"
                    >
                      <Braces size={13} />
                      查看本次输入
                    </button>
                  </div>
                  <div className="grid gap-3 lg:grid-cols-2">
                    {experiment.runs.map((run) => (
                      <article
                        key={run.runKey}
                        className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <div className="truncate font-semibold text-slate-950">
                              {run.modelLabel}
                            </div>
                            <div className="mt-0.5 truncate text-xs text-slate-500">
                              {run.promptLabel}
                            </div>
                          </div>
                          <span
                            className={`shrink-0 rounded-md border px-2 py-1 text-xs font-semibold ${actionClass(run.result.decision.action)}`}
                          >
                            {actionLabel(run.result.decision.action)}
                          </span>
                        </div>
                        <p className="mt-3 min-h-12 leading-6 text-slate-800">
                          {run.result.decision.summary || run.error || "--"}
                        </p>
                        {run.result.trade ? (
                          <div className="mt-3 rounded-lg border border-emerald-100 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800">
                            Buy {run.result.trade.side} ·{" "}
                            {run.result.trade.bucket} ·{" "}
                            {run.result.trade.buyPriceCents}¢
                          </div>
                        ) : null}
                        <div className="mt-4 flex flex-wrap gap-2 border-t border-slate-100 pt-3">
                          <button
                            type="button"
                            onClick={() =>
                              setView({
                                title: `${run.modelLabel} / ${run.promptLabel} · 完整 messages 入参`,
                                content: run.messagesJson,
                              })
                            }
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                          >
                            <Braces size={13} />
                            入参
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setView({
                                title: `${run.modelLabel} / ${run.promptLabel} · API 请求参数`,
                                content: run.requestJson,
                              })
                            }
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                          >
                            <Braces size={13} />
                            请求参数
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setView({
                                title: `${run.modelLabel} / ${run.promptLabel} · 模型 RAW 返回`,
                                content:
                                  run.rawResponse ||
                                  run.error ||
                                  "没有收到模型 RAW 返回。",
                              })
                            }
                            className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1.5 text-xs font-medium text-indigo-700 hover:bg-indigo-100"
                          >
                            <Braces size={13} />
                            RAW 返回
                          </button>
                        </div>
                      </article>
                    ))}
                  </div>
                </>
              ) : (
                <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center text-slate-500">
                  选择模型与 Prompt 后运行。每个组合会使用当时的 METAR、TAF、NWP
                  与盘口数据。
                </div>
              )}
              {view ? (
                <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
                  <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
                    <div className="min-w-0">
                      <div className="truncate font-semibold text-slate-900">
                        {view.title}
                      </div>
                      <div className="mt-0.5 text-xs text-slate-500">
                        JSON 已格式化展示；复制保留原始响应内容
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => void copy(view.content)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                      >
                        {copied ? (
                          <Check size={13} className="text-emerald-600" />
                        ) : (
                          <Copy size={13} />
                        )}
                        {copied ? "已复制" : "复制原始数据"}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setView(null);
                          setCopied(false);
                        }}
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                        title="关闭数据查看器"
                      >
                        <X size={15} />
                      </button>
                    </div>
                  </div>
                  <pre className="max-h-[30rem] overflow-auto bg-slate-950 p-4 font-mono text-xs leading-5 text-slate-100">
                    <code>{formattedJson(view.content)}</code>
                  </pre>
                </section>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
