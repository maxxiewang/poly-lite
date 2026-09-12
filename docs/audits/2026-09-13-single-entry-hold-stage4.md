# 第四阶段：成交与执行边界加固

日期：2026-09-13。用户已明确授权修改代码。承接前3阶段，全部变更仍在本地工作区，尚未部署或提交。

## 规范要求与实现范围

BTC 13m/67c、ETH 14m/68c继续保持每个strategy_key + condition_id一次入场机会，不新增反向SELL、不提高预算或72/73¢执行上限、不改变原重试开关/范围。Hourly和历史15m路径保留原执行行为；共享组件的新增保护由hold选项启用。

## 本轮已实现

1. **最终成交状态**：hold的User WS解析和仓位控制器均要求CONFIRMED；MATCHED、MINED、RETRYING、FAILED不增加持仓。只关联FAK的已知taker order，不把maker列表中的其他订单份额混入。新审计event_type为buy_fill_confirmed，不需要DDL；统计页排除无法判断最终状态的旧hold buy_fill记录，保留原始历史记录供后续对账。
2. **跨窗口归集**：hold使用保留会话集合，市场结束后保持User WS订阅并接受已提交市场的迟到确认，不因新窗口立即丢弃其控制器。没有入场的旧会话可以移除；已尝试提交的会话保留至进程结束。旧socket回调不能向新连接注入消息。
3. **连接健康**：完整凭证、连接OPEN和30秒内PONG是新hold entry的必要条件；连接/心跳失效禁买，认证错误消息使连接失效。断线会标记已触发市场reconciliationRequired，重连订阅全部保留市场，不把重连成功视为完成补账。Worker日志签名包含执行预热/连接健康/对账标记。
4. **预热与截止**：hold等待两条执行daemon的预热成功才开放会话；失败清理未就绪会话，在后台下一pulse重试。首次BUY和重试均复核结束时间、内存gate与就绪状态；manual_trading_control数据库读取之后、队列发送之前再复核。请求携带conditionId/deadlineMs到daemon；新daemon没有对应预热记录则拒绝该hold BUY。
5. **签名后截止复核**：隔离安装并检查V2 SDK 1.1.0源码后，确认createAndPostMarketOrder含版本更新隐式重试。guarded hold改为createMarketOrder、截止复核、单次postOrder，仍使用相同FAK预算/价格上限。预热保存version并传入签名，避免信号路径为version新增读取。其他策略保留原便捷方法。已发POST不保证能在截止前到达交易所，也不能撤回；本地deadline是发起边界保护，不是交易所原子保证。
6. **报价时序**：hold引擎拒绝乱序覆盖、未来/过旧报价；报价间隔超出既有5秒quote-age后清除旧arming。REST使用请求开始时间且不能覆盖请求期间到达的更新WS报价；hold Market WS使用消息timestamp，批量price_changes先应用两边再决定crossing，避免在同一事件中虚构先后方向。
7. **暂停抑制故障**：seal写失败保留待写集合，后台重试，未完成期间禁止进一步hold entry。若Worker启动时已进入13m/14m信号窗口，整场当前市场不补入场，防止把启动前错过的首次crossing或失败落盘的抑制当作新机会。该规则会减少异常重启后的入场机会，是明确的安全收紧。
8. **最终成交审计重试**：hold最终成交审计写失败后，原始证据保留在进程内队列并由pulse重试，期间禁止新增hold entry。避免控制器去重后证据永久消失在本次进程内；它仍不是跨进程持久化恢复机制。

## 验证结果

- Node v24.18.0符合要求。
- **96项测试通过，0失败**：crypto-15m-hold-safety、crypto-15m-fak-retry、crypto-15m-threshold-engine、crypto-15m-reversal-position-controller、polymarket-v2-execution、hold-entry-evidence、position-performance、crypto-stats、crypto-hourly-threshold-engine。
- 新安全测试覆盖：最终状态过滤、重复确认、跨窗口迟到确认、旧socket隔离、断线与失效心跳、认证错误、过期/冷启动/未就绪禁买、重试审计后暂停、seal失败后台重试、乱序/陈旧行情、coalesced双边同时crossing、迟到REST、预热失败重试、启动跳过已开始窗口、最终成交审计重试。
- SDK专项测试覆盖：未预热拒绝、签名前过期、签名期间过期、正常单次POST、POST错误不隐式重试。
- `tsc --noEmit --incremental false`通过；`git diff --check`通过，只有行尾转换提示。
- 所有订单操作均mock；没有运行生产入口，没有加载.env.production，测试DB_PATH=:memory:。
- SDK安装在 `%TEMP%/poly-lite-sdk-audit-20260913`，通过NODE_PATH用于离线测试，未改package.json/lockfile。实际SDK代码确认来自1.1.0。
- 尝试重建本机SQLite失败：实际node_modules是better-sqlite3 **9.6.0**，与package.json声明12.1.0不一致；Node24无对应预编译文件，且本机缺少Visual Studio C++构建环境。因此真实SQLite事务与stats API数据库集成仍未通过，不能把本机依赖状态推断为生产状态。

复跑命令（next目录，不加载生产环境）：

```powershell
$env:DB_PATH=':memory:'
$env:NODE_PATH=Join-Path $env:TEMP 'poly-lite-sdk-audit-20260913/node_modules'
node --import tsx --test tests/crypto-15m-hold-safety.test.ts tests/crypto-15m-fak-retry.test.ts tests/crypto-15m-threshold-engine.test.ts tests/crypto-15m-reversal-position-controller.test.ts tests/polymarket-v2-execution.test.ts tests/hold-entry-evidence.test.ts tests/position-performance.test.ts tests/crypto-stats.test.ts tests/crypto-hourly-threshold-engine.test.ts
node node_modules/typescript/bin/tsc --noEmit --incremental false
```

## 尚未完成，不能混同为“全部生产风险已解决”

- **断线期间漏报的自动补账未实现**。当前规范只允许User WS作为持仓真值，而文档没有承诺断线重播。此次实现保持归集和重连、明确缺口；PONG只是传输活性，不是独立认证成功回执或成交完整性证明。没有把REST账户仓位或POST成功冒充策略成交。
- **进程重启恢复未实现**。持久market claim仍保护重复入场，持仓与待写成交证据仍为进程内。已尝试入场会话为保留迟到确认而留存至退出；长时间运行需评估内存/订阅规模，后续应基于订单完整终态设计安全归档，不能简单按15分钟丢弃。
- 历史hold buy_fill记录可能使过去已显示的估算盈亏变为未知，这是证据收紧，不是删除真实持仓。历史失败/漏报成交需要只读对账后另行提出修复方案。
- 本地SQLite/数据库API集成、浏览器验证、目标机Node/V2/SQLite和实际环境变量核对、已有订单对账仍未完成。PM2旧环境变量命名与新hold变量命名的偏差仍需目标机核对；未擅自打开重试或修改预算。
- 生产连接与交易所响应的实际时序尚未验证。mock测试证明本地防护分支，不证明交易所零故障。

## 生产影响

尚未部署、未启停策略、未撤单、未执行任何实盘交易。已知源码缺陷已在本地加固，但不能将本报告作为生产上线验收通过。

协议参考：
- https://docs.polymarket.com/api-reference/wss/user
- https://docs.polymarket.com/concepts/order-lifecycle
- npm @polymarket/clob-client-v2@1.1.0 的 dist/client.cjs（createMarketOrder、createAndPostMarketOrder、postOrder、resolveVersion）和dist/http-helpers/index.cjs。
