# BTC / ETH 15m first-entry hold：第一阶段审计

第四阶段状态：已按用户授权完成成交最终状态、跨窗口保留与执行边界等本地加固，96项测试通过；断线漏报自动补账、重启恢复和数据库/生产验收仍未完成。详见`2026-09-13-single-entry-hold-stage4.md`，不得将本文最初问题清单当成最新实现状态。

最新进度：第三阶段已本地修复两个hold策略的缺失成交估算问题，详见`2026-09-13-single-entry-hold-stage3.md`；全部变更尚未部署。FAILED与跨窗口成交问题仍待处理。

日期：2026-09-13。代码基线：5432eee0ce9b96048f287098e81f6334d759a607。
续查状态：第二阶段已在本地修复下列第1、2项，详见同目录 `2026-09-13-single-entry-hold-stage2.md`；尚未部署。本文其余内容保留第一阶段发现的原始证据。旧repro脚本用于复现原始缺陷，修复后其中对应“存在缺陷”的断言预期失败，应使用正式回归测试验证修复。
范围：当前本地源码、模拟提交器、内存/临时数据库测试。未连接生产服务器，未读取生产数据库或凭证，未下单、暂停、修改参数或部署。
用户要求分阶段执行；本阶段停止扩展检查，以下记录用于续查。

## 阶段结论

不能给出“生产无问题”的结论。正常路径的设计是每个 strategy_key + condition_id 最多消费一次入场机会、只买一个方向、没有自动策略 SELL；但已发现会使 Worker 退出、漏记/误记持仓以及误报盈亏的缺陷。

“一单”应理解为一次市场级入场机会：零匹配且启用重试时最多两次 BUY 请求；首次明确零匹配才允许第二次。并非保证成交、满额成交或只有一条成交回报。首次失败、暂停抑制也会消耗该市场的机会。

## 规范要求与当前实现

| 项目 | BTC | ETH |
| --- | --- | --- |
| strategyKey | crypto_15m_btc_13m_67c_single_entry_hold_v2 | crypto_15m_eth_14m_68c_single_entry_hold_v3 |
| 信号观察窗口 | 13:00（含）到15:00（不含） | 14:00（含）到15:00（不含） |
| 默认信号 best ask 阈值 | 0.67 | 0.68 |
| 初次签名 BUY 上限 | 固定0.72 | 固定0.73 |
| 默认预算/最大支出 | $1.10 / $1.10 | $1.10 / $1.10 |
| 默认重试开关 | false | false |
| 重试范围 | 默认下限0.50，固定上限0.72 | 默认下限0.50，固定上限0.73 |
| 自动反向、止盈、止损 SELL | 不触发 | 不触发 |

信号不是到13m/14m时只要报价高于阈值就立即买。必须在开始时间之后先观察到该方向低于阈值，随后触及或越过阈值。开场已高于阈值且从未重新跌下去，不触发。使用本地接收/REST完成时间；不保证恢复断线前或重启前已错过的全市场首次 crossing。

实现入口：next/scripts/crypto-15m-{btc,eth}-threshold-live-worker.ts。
信号：next/services/crypto-15m/threshold-engine.ts:558。
下单：next/services/crypto-15m/crypto-15m-threshold-service.ts:580。
持久锁：next/database/repositories/crypto-15m-threshold-repository.ts:261。

数据库 PRIMARY KEY(strategy_key, condition_id) 和事务 claim 可阻止共享同一数据库的重启/重复实例重复入场。不能推广为不同数据库实例之间的保护。正常完成后引擎 sealed；single_entry_hold 跳过 reverseForEntry，控制器没有被激活的反向持仓，因此不会自动卖出。其他人工/账户操作不在这个保证内。

持有到结束在这里指“不自动卖出”。没有发现这两条服务自动赎回结算款的实现；进程内仓位也没有重启恢复。持仓审计表不是恢复机制。

## 已确认问题（尚未修复）

### 1. P1：下单等待期间可以覆盖首次 claim，导致完成订单时异常退出

位置：threshold-engine.ts:589-638；crypto-15m-threshold-service.ts:517-535；services/strategy-control/live-worker-lifecycle.ts。

advance 仅判断 sealed/expired，没有判断 claimed。首次发出信号到 submitOrder 返回之间，pulse 或后续 WS 可重复发出信号，并将 this.claimed 替换为新时间戳或新方向。旧订单 completeEntry 校验随即失败；catch 再次 completeEntry 也会失败。drainEntries 以 void 启动，没有 rejection handler，生产生命周期会因 unhandledRejection 退出。

复现：UP 0.60 -> 0.67 发出 entry，暂不完成；再次 advance 仍发出entry；UP 0.68 更新后再advance；完成原entry抛出 cannot complete unclaimed single-entry hold。仅正常完成后的“不再入场”测试无法覆盖该窗口。

影响：可能已接受的 BUY 遇到 Worker 退出、仓位状态丢失。持久锁正常时仍阻止第二个市场级 BUY，不能把这个问题描述为已经证明会双向下单。

### 2. P1：接受 BUY 后审计写入抛异常，会跳过订单归属登记

位置：crypto-15m-threshold-service.ts:658-670。

markAttemptSubmitted 在 registerBuyOrder 之前。若数据库写入抛异常，外层 catch 将状态标成 order_submitted，但不会登记已知 orderId。User WS 随后的该订单成交无法归属，只能进入未知订单缓冲。

隔离复现：submitOrder 返回模拟 orderId；markAttemptSubmitted 抛出模拟错误；registerBuyOrder调用数为0，engine状态却为order_submitted。不会因该异常主动补买，但会丢失成交审计与持仓可见性。

### 3. P1：User WS 未就绪或断线时仍能买；切换窗口直接丢弃旧成交会话

位置：crypto-15m-threshold-service.ts:294-304、421-491、580-665。

完整L2凭证只证明取得了凭证，不证明User WS已认证并可接收成交。入口没有User WS readiness检查，close只安排重连；正常进入下一窗口时session=null并关闭旧User WS，handleUserWsMessage拒绝旧session的消息。没有BUY成交补查或跨窗口保留机制。

复现：给旧session注入已知orderId的CONFIRMED消息，在service.session清空后完全被忽略。月底/窗口边缘提交、断线、迟到确认可能漏记实际持仓。当前hold没有自动SELL，仓位不会因此被主动卖掉，但“持续归集迟到成交”的规范未满足。

### 4. P1：没有成交记录时，统计页仍虚构持仓成本和份额并标记已核对

位置：next/app/api/crypto-strategies/stats/route.ts:352-375、555-561。

filledEntryLots找不到已知BUY fill时，回退到requestedShares、requestedNotionalUsd。API methodology却固定fillsReconciled=true。FAK请求已接受不代表满额成交；完全未成交、部分成交漏记、上述WS/审计故障均可能转化为错误的结算盈亏。

该问题由源码直接确认，数据库集成验证受本机SQLite原生绑定缺失限制。不能使用当前统计盈亏反向证明策略实际成交正常。已有成交路径成本也未在这里加入手续费，不能称账户净收益。

### 5. P2：trade状态被忽略，FAILED也增加confirmedShares

位置：crypto-15m-threshold-service.ts:458-480；reversal-position-controller.ts:138-160。

解析trade时丢弃status，控制器仅按tradeId一次性去重。首次见到FAILED会直接入账；先MATCHED后FAILED，失败事件被去重，原份额不回滚。

复现：已知BUY order收到FAILED(size=2)后confirmedShares=2；另一个trade先MATCHED后FAILED再增加2且未扣回。真实最终持仓和界面confirmedShares可能不一致。

协议依据：官方订单生命周期将CONFIRMED列为成功终态、FAILED为永久失败，MATCHED不是最终确认。
https://docs.polymarket.com/concepts/order-lifecycle
https://docs.polymarket.com/api-reference/wss/user

### 6. P1/P2执行边界：首次提交没有截止时间复核，预热也不是交易前硬条件

位置：crypto-15m-threshold-service.ts:373-389、580-651；services/polymarket/fak-order-client.ts:83-96、160-170；scripts/polymarket-v2-execution.mjs:193-237。

首次BUY之前没有检查now >= windowEndMs；重试有截止检查。warmExecution是void异步调用，失败仅写lastError；没有等待市场元数据预热成功才能开信号。daemon可重新创建且队列请求不带deadline。因此入口已过期、排队/冷启动后过期仍可能尝试提交；由交易所是否拒绝决定结果，不能认为本地保证了窗口约束。

复现：将handleEntry当前时间设为900001（窗口结束900000），使用窗口内已产生的entry，submitOrder仍被调用一次。此为入口边界单元复现，不声称交易所一定接受过期单。

### 7. P2：行情时序/新鲜度保护不足

位置：threshold-engine.ts:581-614；crypto-15m-threshold-service.ts:398-412、492-515。

引擎entry候选只检查报价时间不早于start，没有限制当前quote age、未来时间或乱序覆盖。maxSnapshotQuoteAgeMs仅用于快照。REST请求完成可覆盖更晚的WS行情；批量WS逐条立即advance，因此同时间戳双边crossing的引擎保护并不等于服务保留了交易所原始顺序。

隔离复现：报价时间780100，advance(899000)仍发出crossing（quote age=118900ms）。正常WS路径通常立即advance；风险集中在异步hydration/延迟恢复等路径，仍需服务级时序测试核实发生条件，不能把这个纯引擎复现视为生产发生频率。

### 8. P2：暂停抑制落盘失败后没有持久保障；重试门禁后仍插入审计I/O

位置：crypto-15m-threshold-service.ts:557-579、639-653；fak-order-client.ts:183-194。

sealSingleEntryHoldMarket失败被吞掉，仍只在内存complete为control_suppressed。重启后若数据库恢复且策略启用，可把后续crossing当作新的first-entry，违反暂停期间信号不得补发的要求。这需要写失败加重启等前提，未证明正常数据库时会发生。

重试isStrategyRunning后执行recordAttemptRetry和publish，再submitOrder，没有最后复核；提交wrapper内部还查询manual_trading_control数据库。与临界路径内存门禁要求存在差距。故障注入中让recordAttemptRetry将模拟gate设为false，仍提交第二次。实际同步SQLite调用不会让同线程定时器在调用中刷新内存；该测试证明缺少最后复核，不能解释为已观测到真实并发刷新。

## 配置与文档差异

- next/README.md已描述新hold策略与72/73¢上限；AGENTS.md仍写旧10--13m多次crossing和60¢反转，存在规范漂移。未据旧文档擅自改回旧策略。
- ecosystem.config.js仍设置CRYPTO_15M_BTC/ETH_RETRY_ON_REJECTED_ENABLED等旧名字，新Worker读取带13M67/14M68的名字。仅按此PM2文件，新重试开关会使用false默认值；生产.env或实际进程环境是否有新名字尚未验证。
- 预算、信号target与预热分钟可由新环境变量覆盖，72/73¢执行上限固定。表格是源码默认值，不是线上有效配置证明。空字符串数值环境变量会被Number('')转换为0，可造成启动校验失败。

## 已完成验证

- Node v24.18.0符合engines >=24 <25。
- 43项相关测试通过：crypto-15m-threshold-engine、crypto-15m-fak-retry、crypto-15m-reversal-position-controller、strategy-control-status、strategy-control-authorization。
- strategy-runtime-control中不依赖SQLite的内存gate测试通过；其数据库测试及crypto-15m-retry-repository测试因better-sqlite3原生绑定缺失失败，未完成集成验证。
- polymarket-v2-execution测试因本地未安装@polymarket/clob-client-v2而无法加载。package.json声明1.1.0，不代表本机安装或线上版本已核验。
- tsc --noEmit --incremental false通过。它不能替代上面的运行时模块检查。
- 六组隔离故障注入复现执行成功：pending claim覆盖、过旧报价、首次提交过期、接受后审计异常、重试门禁变化、FAILED与旧session消息。所有订单提交均为mock；没有调用真实交易接口。
- 临时复现脚本已缓存到本报告同目录，供下一阶段复用；它使用本机绝对路径导入，迁移机器前需要调整。执行时应保持DB_PATH=:memory:，不能加载.env.production。

## 尚未完成 / 下一阶段入口

1. 优先修复并回归pending claim、接受后登记、跨窗口/断线成交归集、统计虚构成交四项。用户本次只要求审计，尚未修改生产实现。
2. 为两个实际参数分别补充延迟BUY返回、post接受后审计失败、暂停恢复、断线重连和窗口边界的服务级测试。保留shared DB市场锁，避免修复时改变Hourly行为。
3. 在隔离依赖环境补齐V2 SDK和SQLite，完成真实repository事务/重复实例测试与SDK调用检查；不在生产数据库运行测试。
4. 只读核对目标机部署commit、Node/V2/SQLite、实际策略gate和heartbeat、新命名的非敏感参数、已有订单及成交对账。当前尚无线上证据，不能断言线上跑的是本次审计版本。
5. User WS readiness/final-state语义、门禁检查位置和deadline补强需要具体方案；任何预算、阈值、重试范围、启停或部署变更须遵循用户授权。

生产影响：本阶段零交易行为变更。发现的问题仍存在；建议优先完成P1修复和离线验证，不能以本报告作为生产安全验收通过。
