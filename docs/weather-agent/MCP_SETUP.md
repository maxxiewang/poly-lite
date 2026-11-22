# 天气 MCP 第一版：只读观察

## 当前实现与边界

`poly-weather` 提供八个只读工具。Hermes 通过带 Bearer 鉴权的
Streamable HTTP 连接 `weather-mcp`，后者通过固定的 HTTP GET 路径
读取 Next.js 天气接口。

```text
Hermes → http://weather-mcp:3100/mcp
       → http://next-app:3000/api/weather-dashboard 等只读 API
```

| 工具 | 内容 |
| --- | --- |
| `list_watch_candidates` | 配置中的城市、机场、当地时间、研究窗口、用户自评分、回测注册情况；按亚洲/欧洲/美洲分组，组内按分数排序。支持区域、最低评分和研究窗口筛选。实时市场状态明确为未查询。 |
| `get_market_snapshot` | 默认显示价最高的前五档，可选 `limit: 3` 或 `limit: "all"`；返回实际档位总数和截断标记、准确合约标签、订单状态、YES/NO token ID 与获取时间。 |
| `get_weather_reports` | METAR 原文、温度、provider reportTime、获取时间、旧缓存标记和预计出报分钟。 |
| `get_nwp_peak_outlook` | 和风、Tomorrow.io 1 小时及 15 分钟的今日峰值和剩余时段峰值；美国城市另含 NOAA HRRR。返回模型覆盖时段、缺口和当地时间范围。 |
| `get_five_minute_review` | Tomorrow.io 5 分钟预报归档及 METAR 复查。 |
| `get_backtest_overview` | 整张回测字符热力图、各阈值/半小时区域的正负分布、样本信号范围、当前当地时点整列；保留原最优配置和审计信息。 |
| `get_backtest_study` | 完整摘要和审计字段；可按城市当地 checkpoint 和价格阈值查询网格。默认不返回整个网格。 |
| `get_city_context` | 用户经验原文、时区、机场信息；尚无今日观察计划或反馈存储。 |

工具参数 `cityId` 来自城市列表，例如重庆是 6，东京是 3，青岛是 49。没有注册摘要不等于没有信号或零收益。城市评分于2026-10-28按用户指定的[47城向上率名次总积分榜](../../output/weather/first_observed_price_bands_47_cities/47城向上率总积分排行榜.md)分档：第1–8名5分、第9–17名4分、第18–21名（至开普敦）3分，其他配置城市全部2分，包括巴黎、纽约、济南、郑州。原始经验备注保留2026-09-18版本。经验中的时间含义尚待确认，不能自动当成可执行规则。

## 数据口径（必须保留）

- 所有回测仅为全样本描述性历史显示价代理收益。固定 1 USD 名义投入，`y/p - 1`；不是历史 best ask、深度、VWAP 或未来收益预测。
- 查询网格使用城市自身 IANA 时区。默认返回原全样本最优配置，不把局部筛选结果重新命名为最优策略。相邻网格收益不得叠加。
- 回测保留原摘要的日期范围、采样粒度、最大陈旧阈值、archive 缺口及所选规则回放统计。未修改任何城市回测、注册表或数据文件。
- 盘口目前是 **Gamma 显示价格**，单位美元/份，`0.80` 表示 `80¢`。`21°C or below` 和 `21°C` 不能混用。单个快照不能证明急拉、下跌或主力流向。
- `fetchedAt` 是抓取时间，`snapshotGeneratedAt` 是接口生成时间；都不是成交时间。`updatedAt` 是来源的市场元数据更新时间，不是订单簿时间戳。
- 盘口获取超过 90 秒或未来时间标为 stale；METAR 获取超过 120 秒、未来时间或回退旧缓存标为 stale。这是第一版获取新鲜度检查，不代表气象报告已过期或报价必然可成交；报告本身另有 `reportAgeSeconds`。
- 现有 METAR 接口用 `reportTime`，工具明确命名 `providerReportTimeUtc`。尚未分别接入观测时间、发布时间和接收时间。预计出报分钟是配置时刻表，不保证新报告已经发布。
- NWP 峰值在各模型实际覆盖点内计算；Tomorrow.io 1 小时与 15 分钟属于同一提供商，不算两份独立证据。15 分钟曲线只有未来约 6 小时，不能把它的最高点当作全天最高点。`checkedAt` 是 MCP 获取时间，上游模型发布时间不可验证；Next.js 可使用 5–10 分钟缓存。峰值只用于安排观察，不能单独形成下单信号。
- Next.js 重启期间，调用返回明确错误，不把错误伪装为“没有信号”。MCP 不缓存失败；服务恢复后下一次调用会重新请求。

## 部署与接入

按 [NAS 部署说明](../../next/README.md#绿联-nas-部署)运行 `weather-mcp`。
在 Hermes 的 `config.yaml` 中用 [HTTP 示例](./hermes-mcp.example.yaml)
替换原来的 `poly_weather` 条目，Bearer 令牌使用 `WEATHER_MCP_TOKEN`。
更新后重新加载 MCP 或重启 Hermes。

在 `weather-mcp` 容器内可运行以下检查。第一条验证握手和本地工具。
第二条额外查询重庆天气、行情和回测，检查结果中的 `errors` 和
`freshness`。

```bash
node --import tsx scripts/weather-mcp-check.ts
node --import tsx scripts/weather-mcp-check.ts --live
```

在 Telegram 验收：

> 请使用 poly_weather 的 MCP 工具列出亚洲评分至少 4 分的城市，再查询重庆（cityId=6）的市场快照、最近三条 METAR、NWP 峰值展望、城市经验，以及当地 16:05 / 80¢ 的回测。逐项注明数据来源、时间和缺口，只做模拟观察。没有连续价格数据就不要说“急拉”或“正在下跌”。不要创建定时任务或下单。

## 尚未完成

实时 CLOB 买卖档和深度由 `poly_trading.get_clob_order_book` 提供。天气观察工具尚未接入成交序列、持续采集的盘口历史、观察计划保存、模拟决策保存、反馈学习、定时监控、小时汇报和日报。本次没有伪造 `get_market_history` 或保存类工具；后续在真实数据和存储能力完成后添加。

## 离线验证

```bash
cd next
node --import tsx --test tests/weather-mcp.test.ts tests/weather-dashboard-mcp.test.ts tests/weather-cities.test.ts tests/weather-clock.test.ts
npm run typecheck
```

测试覆盖真实 MCP 握手/工具发现、HTTP 启动、输入拒绝、只读工具集合、时区与日期边界、完整档位、旧缓存回退、接口中断恢复、重庆本地回测审计字段及精确网格筛选。模拟接口不读取生产数据库、不发订单。

参考：[Hermes MCP 文档](https://hermes-agent.nousresearch.com/docs/user-guide/features/mcp)、[官方 TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk/tree/v1.x)。

## 先看全图，再定位具体格子

推荐分析顺序：`get_market_snapshot`（默认前五档）→ `get_backtest_overview` → 对需要确认的位置使用 `get_backtest_study`。概览从完整 85×26 网格计算，不仅展示最优格子。热力图用紧凑字符保留全图正负区域和相对强度，同时提供按行/时段的计数、信号数量范围和当前时间整列精确数据。它是图形的结构化表达，尚未提供截图/视觉模型通道；不会假称模型已看过图片。

调用示例：伊斯坦布尔 `cityId: 16, currentPriceCents: 93`。`actualPriceCents` 保留 93，`priceWithinThresholdGrid` 为 false，`chartMarkerThresholdCents` 可为 85，仅解释页面上的限幅标记。**≥85¢ 是触发阈值，不是固定85¢成交价；不能据其历史正收益推断93¢入场收益。** 即使价格在网格内，阈值规则也不是该价格的条件收益估计。`currentPriceCents` 为调用方提供值，仍需与带时间的盘口核对。

正收益格子的比例不是获胜概率：相邻格子使用相同历史市场日，不能当作独立证据或相加成组合收益。符号强度使用本城市全图尺度，不用于跨城市比较。
