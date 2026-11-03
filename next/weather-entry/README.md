# 天气18城盘口扫尾任务

前端入口为 **天气扫尾盘**，桌面路径 `/weather-entry`，手机路径 `/m/weather-entry`。页面只读，每5秒更新。运行日志保留最近20,000条，订单账本持续保留。Web 进程和 worker 须设置同一个 `WEATHER_ENTRY_STATE_PATH`，并能读取同目录的 SQLite WAL 文件。通过项目现有的内部访问边界开放页面和状态 API。

在 `next/` 下用 Node 24 执行 `node --env-file=.env.production --import tsx scripts/weather-entry-worker.ts`。若配置已导出到运行环境，也可用 `npm run weather:entry`。此入口直接执行实盘，条件满足即提交 FAK。生产 `bash deploy.sh` 会预检参数与账本权限，再由 PM2 启动单实例 `weather-entry`。部署时将同一账本路径注入 Web 和 worker。启动后查看 `discovery_complete`、`market_stream_connected`、`subscriptions_changed` 和随后每分钟的 `heartbeat`。

进程每分钟按城市本地日期刷新前一天至未来七天的市场，并持续监听全部温度档 YES 卖一。收到完整快照后，只有在连接保持连续且 Gamma 确认整组尚未开放时，才标记已观察开盘。已开放的市场、断线后的市场仍记录触达及判定原因，缺少开盘证据时跳过下单。观察结果用行情到达本机的时刻做采样，依赖服务器校时与持续连接。首次触达100¢、同一帧多个档位触达、历史缺价或不足60个有效分钟样本，都会消耗该城市日的信号。65¢过滤和门槛都采用卖一，历史显示价回测的笔数与收益需要用实时观察重新核对。

启动时必须配置以下参数。若环境中仍有旧的 `WEATHER_ENTRY_MODE=shadow`，请删除该项或改为 `live`。

| 变量 | 含义 |
|---|---|
| `WEATHER_ENTRY_STATE_PATH` | 独立 SQLite 账本的绝对路径。使用持久目录，同一资金账户只启动一个此策略实例，迁移时保留账本和 WAL 数据。 |
| `WEATHER_ENTRY_PILOT_BUDGET_USD` | 整轮累计试运行预算，每次城市日认领先保留 $4。包括结果不确定的订单，且不会按日或按结算自动释放。 |
| `WEATHER_ENTRY_MAX_PRICE_CENTS` | 明确的全局最高买价，单位美分。实际签名上限还受触发卖一和提交前重新读取的卖一约束。 |

实盘复用现有 daemon 的钱包配置、手动交易控制、限价签名和下单对账。每个城市日最多认领一次，默认 $4 含费上限。下单前重新验证市场可交易、盘口年龄、最小份额和价格精度，信号有效期5秒。若市场最小份额要求高于 $4 可买份额，日志为 `budget_below_minimum_size`。部分成交持有实际份额，余量由 FAK 取消。归档价格史不用于补录盘口或开盘证据。

用 `runId` 串起进程和连接状态，用 `signalId` 串起 `first_touch`、`pre_submit`、`order_claim`、`order_queued` 和 `order_reconciled`。同一信号可跨运行查找。日志只输出选定字段及错误分类，平台原始报文、密钥、签名和鉴权头留在日志之外。

| 日志 | 排查方向 |
|---|---|
| `discovery_failed` / `market_invalid` | Gamma 网络、返回格式或档位身份 |
| `market_stream_gap` / `stream_message_invalid` | WebSocket 连续性、消息时钟或格式 |
| `city_day_summary` / `first_touch` | 城市日是否触达，是否缺开盘证据，历史窗口是否完整 |
| `pre_submit` / `execution_skipped` | 盘口时间、卖一深度、买价上限、最小份额、执行预热 |
| `order_not_sent` / `order_result_unknown` | 分别是队列发出前终止、或提交结果待查。城市日账本均保留。 |
| `reconcile_manual_review` | 提交结果未知且缺订单 ID。记录该资产挂单情况，需按账户的订单和成交记录人工核对。 |
| `order_reconciled` | 按订单 ID 核对平台状态、成交份额、均价和名义金额。费用及含费实际支出没有可靠回执时为 null。 |

迁服验收先检查实际运行用户的 Node 版本、部署进程、时钟和日志目录。账户读权限、余额、授权和历史订单查询在目标机独立核对。实盘入口一旦启动并达到条件即可提交真实订单，启动前需确认买价上限和累计试运行预算。

停机前可在新机的 `next/` 目录执行
`node --env-file=.env.production --import tsx scripts/weather-entry-preflight.ts`。
该预检只读取配置和文件权限。PM2 日志可用 `pm2 logs weather-entry --lines 100` 查看。
首次上线先同步包含本次变更的 main，确保执行到新版部署脚本。
