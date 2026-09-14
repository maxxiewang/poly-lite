# Polymarket 天气热门档策略：回测与生产下单规格

## 1. 参数的含义

每个城市、每个规则只有两项研究参数：

| 参数 | 示例（东京当前全量历史峰值） | 含义 |
|---|---:|---|
| `checkpointLocal` | `12:35`（Asia/Tokyo） | 当地时间的第一次决策时点 |
| `thresholdCents` | `71` | 热门 YES 档的显示价格达到或超过的触发线 |

`thresholdCents` 是**触发线**，不是单笔投入金额，也不保证成交价为 71¢。
历史东京 `12:35 / 71¢` 的平均触发显示价格为 82.12¢。生产下单还必须独立设置：

| 独立风控参数 | 当前状态 |
|---|---|
| 单笔预算 `stakeUsd` | 未定义；需明确授权 |
| 实际最大买入价 `maxAskCents` | 未定义；需明确授权 |
| 实盘启用开关 | 未实现、不得默认启用 |

因此，不能把“达到 71¢”实现为“允许以任意高于 71¢ 的 ask 买入”。

## 2. 回测规则

目标是当日最高温度事件的互斥 YES 温度档位。每个城市日最多一笔。

1. 取得该城市日全部温度档位，验证已结算且只有一个 YES 赢家；否则剔除。
2. 在 `checkpointLocal` 时刻，对所有当时已开放档位取最后一个历史 YES 价格。回测要求每个档位最后价格不早于检查时点 5 分钟。
3. 将 YES 价格最高的档位定义为热门档；价格相同按数值温度、标题、token 的固定顺序打破平局。
4. 若该热门档 `p >= thresholdCents / 100`，在检查时点记为一次入场。
5. 否则从该时点之后监控到当地 17:00 与事件实际 `closedTime` 两者中较早者：任一时刻完整新鲜面板上的热门档首次满足阈值时，记为入场。`endDate` 仅保留作审计，不能假定它等于实际停盘时刻。检查时点之前是否达到过阈值不影响资格。
6. 若当日未触发，记为 `no_signal_before_end`，不是亏损交易。
7. 结算时，所选 token 是唯一赢家则 `y=1`，否则 `y=0`；价格序列代理收益为 `y - p`。

`prices-history` 的 `p` 是历史显示价格代理，不是历史 best ask、VWAP、盘口深度或保证成交价。因此 `y-p` 只能用于研究比较，不能宣称是真实 PnL。

## 3. 数据与可复现命令

每个城市必须先下载完整已结算市场档案，再从本地档案回放。原始档案包含：

- `polymarket_{city}_temperature_markets_full.csv`：事件、所有温度档、token、最终赢家；
- `polymarket_{city}_temperature_price_history_1m_full.csv`：每个 token 从开盘到实际 `closedTime` 的所有可得一分钟价格点；
- `polymarket_{city}_temperature_history_full.manifest.json`：范围、API 请求与历史缺口清单。

```bash
python scripts/download_polymarket_temperature_city_history.py \
  --city Tokyo --start-date 2026-03-10 --end-date 2026-09-13

python scripts/backtest_polymarket_weather_hybrid_threshold_grid.py \
  --city Tokyo --checkpoint-times 12:35 --thresholds-cents 60,61,62,63,64,65,66,67,68,69,70,71,72,73,74,75,76,77,78,79,80,81,82,83,84,85 \
  --market-archive output/weather/polymarket_tokyo_temperature_markets_full.csv \
  --price-archive output/weather/polymarket_tokyo_temperature_price_history_1m_full.csv
```

## 3.1 后续城市统一回测标准

除非报告明确写出例外，所有新增城市采用以下标准，避免为某城市事后缩小时间或阈值范围：

| 项目 | 统一标准 |
|---|---|
| 数据范围 | 该城市从最早可发现的已结算最高温度市场日至下载日的全部市场日 |
| 原始数据 | 每个温度档从开盘到事件实际 `closedTime` 的完整可得一分钟 `p` 序列，保存于 `output/weather/`；`endDate` 只作审计字段 |
| 时区 | 该城市当地 IANA 时区 |
| 时点网格 | 当地 `10:00` 至 `17:00`，每 5 分钟一次，含端点 |
| 阈值网格 | 60¢ 至 85¢，每 1¢ 一档，含端点 |
| 面板新鲜度 | 每个活跃温度档的最后历史价格距决策时点最多 5 分钟 |
| 入场结构 | 本文第 2 节的混合 checkpoint + 后续首次 crossing 规则；每城市日最多一笔；监控截止为当地 17:00 与实际 `closedTime` 两者中较早者 |
| 报告口径 | 全量市场日、有效面板日、触发日、命中率、平均显示价、`y-p` 代理收益及所有剔除原因 |

`10:00–17:00` 覆盖城市日的早盘至傍晚确认阶段；17:00 是统一的研究收盘窗口，不将深夜成交或结算价格纳入。后续 crossing 同样只监控到当地 17:00 与实际 `closedTime` 两者中较早者。

## 4. 东京当前研究结果（全量历史、非真实 PnL）

截至 2026-09-13，东京有 187 个已结算市场日；原始档案有 2,045 个温度档、6,950,382 条一分钟价格点。

在固定 `12:35`、阈值逐 1¢ 测试的结果中，峰值是：

| 规则 | 命中 | 平均显示价 | 显示价代理收益 |
|---|---:|---:|---:|
| Tokyo `12:35 / 71¢` | 99 / 108，91.7% | 82.12¢ | +9.54¢ |
| Tokyo `12:35 / 70¢` | 98 / 108，90.7% | 81.70¢ | +9.04¢ |
| Tokyo `12:35 / 72¢` | 99 / 108，91.7% | 82.44¢ | +9.22¢ |

这是对历史全样本的描述性峰值，不是已获授权的实盘策略。

也不能据此声称“混合入场规则优于所有其他规则”。当前网格只在**混合规则内部**比较不同时间点与阈值；尚未以同一城市、同一完整档案、同一价格/费用假设，逐一比较：

- 只在 checkpoint 入场、之后不监控；
- checkpoint 后只等 crossing、即使 checkpoint 已达阈值也不立即入场；
- 全天首次 crossing，不设 checkpoint。

只有完成这组同口径的消融比较后，才能判断混合规则是否确实优于其他入场结构。

## 5. 生产下单逻辑（目标规格，尚未实现）

生产实现必须使用实时行情/订单簿，而非历史 `p`：

1. 在城市当地 `checkpointLocal` 建立该目标日事件的完整 token 面板，并确认事件、档位和唯一结算规则均有效。
2. 从实时订单簿获得每档 YES 的最新可交易价格；定义并执行比回测更严格的 `maxQuoteAge`。没有完整新鲜面板则当天不交易。
3. 以实时显示/可交易价格选热门档，执行与回测相同的 checkpoint 或后续首次 crossing 逻辑。
4. 信号出现后读取所选 YES token 的实际 `bestAsk`；仅当 `bestAsk <= maxAskCents` 时，才以固定 `stakeUsd` 提交限价 FAK BUY。否则记录 `ask_above_cap` 并不交易。
5. 用 `(eventSlug, strategyKey, marketDate)` 作为幂等键。无论监控阶段发生多少次 crossing，同一城市日只能提交一次 BUY。
6. 仅交易所成交回报可确认成交；FAK 零成交、部分成交、超时和拒单必须分别审计，不能当作已持仓。
7. 市场结束、数据缺失、参数缺失、风控状态未知时均 fail closed。

建议策略键格式：`weather_hot_bucket:{city}:{HHMM}:{thresholdCents}`，例如 `weather_hot_bucket:tokyo:1235:71`。在明确授权前，该键只能处于研究/dry-run 状态，不能提交订单。

## 6. 上线前必须补齐的决策

- `stakeUsd`、`maxAskCents`、允许的成交滑点和手续费假设；
- 实时面板的新鲜度、断线处理和市场/事件映射来源；
- 预算上限、单日亏损上限、失败重试与暂停机制；
- 以历史 ask 或前瞻记录验证真实成交 PnL，而不是只验证 `p` 代理；
- 用户对任何实盘下单的明确授权。
