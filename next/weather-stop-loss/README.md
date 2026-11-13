# 天气现有持仓：买一30¢止损

这是实盘服务，默认启用，不需要 shadow/live 切换。生产 `deploy.sh` 预检后自动启动 PM2 单实例 `weather-stop-loss`，沿用 `.env.production` 中的钱包、签名、API 凭证和项目 `DB_PATH`。不需要 Hermes 发起卖单。设置 `WEATHER_STOP_LOSS_ENABLED=false` 可以停止该服务执行；已登记资产的所有权保护不会因此自动释放，以免未知订单与其他执行方冲突。

## 生效范围

第一次成功初始化时读取当前钱包非 redeemable 持仓，只登记 `highest-temperature-in-...-on-...` 事件的 YES，并用 Gamma 校验 condition、market slug、YES token 和交易开放状态。人工接管的持仓跳过。范围不限于当前入场清单，因此仍持有的旧城市天气仓位也受保护。持仓读取使用Data API v2，逐页跟随游标直至结束；分页出错、游标循环或超过100页保护上限会拒绝初始化，不用截断结果建立清单。

初始token及份额一次性写入 `weather_stop_cohorts` / `weather_stop_positions`。重启、重新部署不重新捕获，不自动加入后续买入或扩大份额。首次成功快照为空时也固定为空；状态接口会明确显示。不要删除账本来“重试”，尤其是有未知订单时。手工加仓也不会增加可卖份额上限。

## 触发和卖出

- 同一YES token的新鲜best bid≤0.30，REST再次确认后持久化进入退出中。启动时已低于30¢也会触发。触发后反弹不撤销退出。
- WS作为快速唤醒；REST兜底每token正常约2秒检查一次，最多4个并行检查，网络请求和排队会增加延迟。只使用完整REST快照的买一，5秒陈旧上限、最多1秒超前。空买盘不当作0价，不使用显示价、卖一或历史价触发。
- 卖出FAK以**市场最小tick作为最低卖价**。例如tick=0.001，最低签名卖价是0.1¢，不是30¢。这按“触发即卖”的授权实现，允许在30¢以下继续成交，不能承诺卖在30¢或全部成交。
- 数量取剩余接管份额与CLOB条件代币余额的较小值，向下保留两位小数。余额使用CLOB读取，不能用可能延迟的Data API估计卖出余量。低于市场最小数量则保留异常状态，不报清仓成功。
- 每次只签名并POST一次；不走SDK的隐式版本重试。显式拒绝或确定未发送可在15秒退避后再尝试。提交超时、断进程、缺失订单号等结果不明时进入unknown，不自动重发。
- 有订单号时，重启后先查询该订单。只有终态且成交数量可确定，才从剩余份额扣减并释放该次执行锁；下一轮仅卖余量。未知成交量不会视为0。

## 互斥、恢复和异常

共享 `weather_execution_locks` 按钱包/token互斥。程序公共买卖接口、Hermes MCP均经过该门禁；接管token拒绝其他自动买卖，即使止损完成也不自动开放，避免延迟请求重新买入。此门禁不能拦截用户在交易所网页或外部钱包直接下单。

已有挂单不自动撤销，记录 `open_orders_block_exit`。旧Hermes或入场账本中未确定的请求也会阻止退出。项目人工接管开关仍优先于自动卖出。余额为0但没有确认成交时只记录 `no_sellable_balance`，不声称已止损。

本机进程锁以钱包、主机、PID防止手动启动第二份服务；活进程的锁不随时间到期。死进程重启可恢复。迁移主机时必须先停止旧主机并核对进程锁；不同主机的旧记录不会自动抢占。unknown及外部未知请求锁不自动清除，须用交易所订单/成交证据核对后处理。

`weather_stop_positions` 保存当前状态，`weather_stop_events` 保留最近20,000条事件。每10秒记录心跳。状态API为 `/api/weather-stop-loss`，沿用项目现有内部访问边界；返回初始/剩余份额、状态、订单ID、异常说明、最近50条事件及30秒心跳健康判断，不含凭证。

部署后检查：

```bash
pm2 logs weather-stop-loss --lines 80
```

应看到 `cohort_initialized`、`stream_connected`、`heartbeat`。首次已初始化的重启不重复打印cohort事件。同时检查API的 `initialized`、接管列表、`health.healthy`；PM2显示online本身不代表API初始化或成交已成功。断线持续期间以REST补查；请求失败不触发交易。`submission_unknown_manual_review`、`external_order_history_unknown`、`other_execution_pending`需核对订单后处理，不能直接清表。

## 验证与交付边界

离线测试覆盖30¢边界、跳跌、空/陈旧盘口、反弹、部分成交、未知响应、重启、共享执行门禁、旧未知订单、进程锁、范围固定及原买入/MCP回归。测试只用内存或临时数据库，不使用生产数据库，不启动实盘worker。止损服务不修改入场条件。

这是交易执行功能，不是标准checkpoint城市回测，不新增研究摘要或前端回测注册。尚未验证生产网络、实际盘口深度和真实成交；历史显示价回测不能验证best bid实盘误止损率。监控/持仓读取失败、无买单、最小数量限制或结果未知都可能使退出不能完成，状态接口和日志会保留原因。

本次验证：71项相关离线测试通过，TypeScript全项目检查、部署脚本语法、PM2单实例配置及git差异检查通过。未运行加载生产环境的完整Next构建、未部署、未查询实际持仓、未下单；完整构建仍由deploy.sh执行。

### 初始化卡住的只读诊断

若PM2在线但日志只有 `initialization_retry`，该进程尚未进入监控。新日志包含 `stage`（持仓API、人工控制查询、Gamma查询、市场身份校验或清单写入）、HTTP状态及网络/SQLite错误码，不输出原始响应、URL、错误堆栈或凭证。初始化失败会写入状态API并标记 `health.healthy=false`。

同步代码后，在生产 `next/` 目录运行以下命令可单独检查公开持仓和市场接口，无需重启实盘服务：

```bash
node --env-file=.env.production --import tsx scripts/weather-stop-loss-diagnose.ts
```

该命令只读取配置及公开API，不连接SQLite、不查询人工托管开关、不修改接管清单、不启动交易、不下单。它通过并不能证明SQLite或实际下单正常；服务日志的 `manual_control_lookup`、`cohort_persistence` 仍需另行观察。不要因为初始化失败而清空账本。


### 2026-11-14：持仓接口410修复

生产日志确认初始化在 `positions_api` 收到HTTP 410。官方[迁移说明](https://docs.polymarket.com/migrate/data-api-v1-to-v2)宣布旧Data API于2026-11-02退役。已迁移至 `/v2/positions`，按[官方OpenAPI](https://data-api.polymarket.com/v2/openapi.json)适配 `{data,pagination}`、snake_case字段及游标分页。使用 `current_size` 而非累计买入 `total_size`；`OPEN`包含待赎回仓位，因此本地排除redeemable/CLOSED以保持原接管范围。27项持仓、诊断、止损和MCP相关离线测试通过；未连接生产账户、未下单。本地直接API探测网络超时，生产连通性和实际成交仍须部署后核对。
