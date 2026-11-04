# 天气18城盘口扫尾任务

前端入口为 **天气扫尾盘**，桌面路径 `/weather-entry`，手机路径 `/m/weather-entry`。页面只读，每5秒更新。运行日志保留最近20,000条，订单账本持续保留。Web 和 worker 共用项目 SQLite 的 `DB_PATH`，默认使用仓库根目录的 `poly_data.db`。通过项目现有的内部访问边界开放页面和状态 API。

在 `next/` 下用 Node 24 执行 `node --env-file=.env.production --import tsx scripts/weather-entry-worker.ts`。若配置已导出到运行环境，也可用 `npm run weather:entry`。此入口直接执行实盘，条件满足即提交 FAK。生产 `bash deploy.sh` 会预检参数与账本权限，再由 PM2 启动单实例 `weather-entry`。部署时将同一个项目数据库路径注入 Web 和 worker。启动后查看 `discovery_complete`、`market_stream_connected`、`subscriptions_changed` 和随后每分钟的 `heartbeat`。

进程每分钟按城市本地日期刷新市场，并监听各温度档 YES 卖一。实时卖一从该城门槛下方跨到门槛或以上时评估入场。同一帧多个档位跨越则不入场，有完整历史窗口的候选才消耗该城市日机会。开盘覆盖保留为诊断信息。

目标档前60分钟的65¢底线使用 Polymarket `prices-history` 的一分钟历史价格。以实时跨越消息的时间为窗口截止，逐分钟取该时刻或更早、最长陈旧5分钟的价格，排除跨越时刻及之后的价格。必须有60个有效分钟且全部≥65¢。历史不足继续盯盘，不将缺失判为合格。程序每10秒最多预取4个距门槛20¢以内的档位，缓存失效或覆盖不足时可在同一次信号有效期内补查。实时卖一仍决定是否跨越，当前订单簿负责下单复查。

恢复入口也可使用历史价验证跨越。最近5分钟须出现同一档的门槛下方和门槛以上两个可用历史点，跨越前60分钟须完整且最低≥65¢。对同一城市日、同一档，若日志明确记录旧单笔上限不足、旧版预热期间报价失效，或下单前被旧版盘口年龄上限拦截，且账本没有认领，也可用当前过去60分钟的历史价重新评估。仅当唯一候选通过时才进入复查，每城市日记录一次恢复尝试。当前订单簿的卖一仍须达到门槛，其他盘口检查、预算和一次提交的规则照常执行。

实时流接受时间戳有效且有序的延迟报价。乱序和重复报价会被丢弃，无效或超前超过1秒的时间戳会使对应档位失去覆盖。连接约25秒未收到消息时重连。已开放市场缺价时，每15秒轮查最多4个档位的 REST 盘口，只接受新鲜卖一，从确认时开始积累样本。补读不会生成跨越或回填旧样本。显示价回测与此实盘口径需要分别统计。

启动时必须配置以下参数。若环境中仍有旧的 `WEATHER_ENTRY_MODE=shadow`，请删除该项或改为 `live`。

| 变量 | 含义 |
|---|---|
| `WEATHER_ENTRY_PILOT_BUDGET_USD` | 整轮累计试运行预算，每次城市日认领先保留单笔含费上限对应的金额。包括结果不确定的订单，且不会按日或按结算自动释放。 |
| `WEATHER_ENTRY_MAX_SPEND_USD` | 单笔含费上限，默认 $5。累计预算至少等于这个值。 |
| `WEATHER_ENTRY_MAX_PRICE_CENTS` | 明确的全局最高买价，单位美分。实际签名上限还受触发卖一和提交前重新读取的卖一约束。 |
| `WEATHER_ENTRY_MAX_SPREAD_CENTS` | 全部18城共用的买卖价差上限，默认30¢。价差等于上限可以通过，买一仍须严格大于60¢。 |

实盘复用现有 daemon 的钱包配置、手动交易控制、限价签名和下单对账。每个城市日最多认领一次，默认 $5 含费上限。先并行确认市场状态和预热买入执行器，再读最终盘口并核对买一、卖一、价差、最小份额和价格精度。盘口复查通过后，发单须在5秒内完成排队和签名。预热单独限时5秒，Gamma 和盘口请求各限时1.75秒，遇到临时网络错误可多读一次。最终 REST 快照的年龄记录在 `bookAgeMs`，快照时间戳无效或超前超过1秒时跳过。FAK 提交不重试。若市场最小份额要求高于单笔上限可买份额，日志为 `budget_below_minimum_size`。部分成交持有实际份额，余量由 FAK 取消。历史价和实时盘口各自记录，历史价不作为下单报价。

用 `runId` 串起进程和连接状态，用 `signalId` 串起 `first_touch`、`pre_submit`、`order_claim`、`order_queued` 和 `order_reconciled`。同一信号可跨运行查找。日志只输出选定字段及错误分类，平台原始报文、密钥、签名和鉴权头留在日志之外。

| 日志 | 排查方向 |
|---|---|
| `discovery_failed` / `market_invalid` | Gamma 网络、返回格式或档位身份 |
| `market_stream_gap` / `stream_message_invalid` | WebSocket 连续性、消息时钟或格式 |
| `city_day_summary` / `first_touch` | 是否观察到跨越，以及目标档历史窗口是否完整 |
| `pre_submit` / `execution_skipped` | 盘口时间、卖一深度、买价上限、最小份额、执行预热 |
| `quote_recovery` / `pre_submit_read_retry` | 盘口缺价补读及下单前只读请求重试 |
| `order_not_sent` / `order_result_unknown` | 分别是队列发出前终止、或提交结果待查。城市日账本均保留。 |
| `reconcile_manual_review` | 提交结果未知且缺订单 ID。记录该资产挂单情况，需按账户的订单和成交记录人工核对。 |
| `order_reconciled` | 按订单 ID 核对平台状态、成交份额、均价和名义金额。费用及含费实际支出没有可靠回执时为 null。 |

迁服验收先检查实际运行用户的 Node 版本、部署进程、时钟和日志目录。账户读权限、余额、授权和历史订单查询在目标机独立核对。实盘入口一旦启动并达到条件即可提交真实订单，启动前需确认买价上限和累计试运行预算。

停机前可在新机的 `next/` 目录执行
`node --env-file=.env.production --import tsx scripts/weather-entry-preflight.ts`。
该预检只读取配置和文件权限。PM2 日志可用 `pm2 logs weather-entry --lines 100` 查看。
首次上线先同步包含本次变更的 main，确保执行到新版部署脚本。
