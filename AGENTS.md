# Polymarket Crypto 仓库协作规范

## 范围与当前运行形态

- 本仓库只维护 Polymarket crypto 策略、执行与审计。不要恢复已移除的天气、A 股或
  其他历史业务。
- 生产有三个彼此隔离的 Worker：一个 BTC/ETH Hourly Worker、一个 BTC 15m Worker、
  一个 ETH 15m Worker。修改任一策略、Dashboard 或审计时，不得改变另外两条策略的
  下单行为、启动方式或风险参数。
- 当前 15m 规则：BTC 10--13m 为 65¢ checkpoint/crossing，ETH 为 75¢；二者均有
  14:00--15:00 的 60¢ 连续反转兜底腿。当前 Hourly 规则与回测结论放在
  `next/README.md`，策略阈值变化应先更新该文档和相应测试，勿只改环境变量或本文件。

## 策略生命周期、回测与动态启停

- Crypto 回测实验可以持续新增，但“回测策略”“dry-run 候选”和“获准实盘策略”必须
  明确分层。仅做研究或回测的策略不得加入 PM2 生产入口、不得打开 `realOrdersEnabled`，
  也不得因为回测结果较好就自动进入实盘 catalog；从候选晋升实盘前必须取得用户明确授权。
- 回测使用独立的 experiment/strategy key 和独立输出目录，并记录样本区间、参数、费用/
  滑点假设和生成时间。测试与回测只允许使用历史数据、内存数据库或临时数据库，禁止读取后
  写回生产数据库，也不得复用生产幂等 claim 作为实验状态。
- 每个能独立产生信号、独立 claim 或独立下单的生产逻辑都必须拥有稳定且不可随意改名的
  `strategyKey`。共享一个 Worker 不等于共享一个策略开关；例如 Hourly 各 entry leg 应按
  独立 key 管理，而只共享行情和同 condition 的策略仓位控制器。
- 获准接入实盘的新增策略必须登记到 `next/services/strategy-control/strategy-catalog.ts`，
  标明所属 group、Worker、资产、展示名称和规则摘要。**所有新增策略的初始状态必须为
  `paused`**；部署、预热、凭证检查和离线验证完成后，才允许由获授权操作人显式启用。
- 动态启停以 `strategy_runtime_controls` 为持久化期望状态；每个生产 Worker 使用
  `StrategyRuntimeGate` 在后台刷新自己的内存快照。正常信号判断、首次 BUY 提交和 FAK
  重试的临界路径只允许读取内存，不得为读取策略开关增加 SQLite、REST 或其他网络 I/O。
  控制存储缺失、状态未知或刷新失败时必须 fail closed，不得沿用不确定的 running 状态。
- `paused` 的语义是禁止该策略发起新的 BUY，以及禁止由这个新 entry 触发反向 SELL；它
  不是停止 Worker。Market WS、User WS、成交归集、已发订单 reconciliation、迟到成交处理
  和既有仓位控制必须继续运行。暂停期间已跨越的信号应记录为 `control_suppressed`，恢复后
  不得补发；已经提交交易所的 FAK 不得声称能够由暂停动作撤回。
- 控制门禁至少检查两次：一是在生成/消费 entry、写入订单 claim 之前，二是在真正触发
  `reverseForEntry` 和首次 BUY 之前；明确零匹配后的有界重试也必须再次检查。检查与调用
  submitter 之间不得插入数据库或网络读取，避免扩大状态变化竞态窗口。
- 单策略和分组启停都必须追加写入 `strategy_control_events`，记录操作人、原因、旧状态、
  新状态和批次；暂停信号写入 `strategy_control_suppressions`。分组切换必须使用一个数据库
  transaction，不能留下部分策略已切换、部分未切换的状态。
- Dashboard/API 只能接受 catalog 白名单中的 key；控制写接口默认关闭，启用前必须具有
  明确的管理端访问边界、同源保护和操作审计。页面展示应区分数据库期望状态与 Worker
  实际确认状态。只有新鲜且唯一的 Worker heartbeat 所报告的内存状态和 `observed_version`
  同时匹配数据库期望值，才允许显示“已确认”；启动中、版本不一致、重复实例、同步降级、
  致命异常和心跳超时均不得显示为已生效。Worker 未确认安全暂停时，Web 端不得执行启用，
  但应始终允许写入更安全的暂停期望状态。
- 每个生产 Worker 必须在启动控制 gate 后报告 `starting`；完成凭证和交易资格检查后、首次
  service pulse 之前，必须成功持久化 `running`，持久化失败不得进入首次 pulse。正常退出报告
  `stopping`，启动失败、未捕获异常和未处理
  Promise rejection 报告 `failed`，控制读取或 heartbeat 写入失败报告 `degraded` 并立即在
  内存 fail closed。heartbeat 写入不得进入信号或订单提交调用栈。
- 增加新 Worker 或把策略迁移到另一个 Worker 时，必须把它接入相同的内存 gate、状态日志
  和控制审计；不得另写只读环境变量、只在进程启动时生效的临时开关，或绕过公共门禁直接
  调用订单 daemon。

## 交易执行硬约束

- 生产执行仅使用 `@polymarket/clob-client-v2`；不引入旧 `@polymarket/client`、
  统一 SDK 或执行 fallback。
- BUY FAK 必须携带策略阈值作为签名 `maxPrice` 和固定预算；信号触发路径不能为了
  临时估价额外 REST 读取订单簿。市场元数据在预热阶段加载。
- 对 CLOB 明确的“FAK 零匹配”拒绝，15m 与 Hourly 最多可按一次新鲜 REST best ask
  重试；该 ask 必须落在各自明确配置的风险区间内。网络、限流、认证、超时或其他不确定
  结果不得重试。原始策略 cap 留在 `max_price`，重试 cap 写入 `retry_price`。
- 15m 与 Hourly 的 BUY 和反向 SELL 使用独立 V2 daemon，以免相互排队；预热必须同时
  覆盖两个 daemon。不得在 crossing/反向临界路径新建 daemon 或重新加载 market metadata。
- FAK 可部分成交或完全取消。POST 成功、`matched` 文本状态、估算份额均不等于实际
  持仓；以交易所成交回报为准。
- 任何策略预算、阈值、时间点、价格上限、重试范围、实盘开关、撤单或部署行为都属于
  交易规则，变更前必须得到用户明确授权。禁止使用生产数据库做测试或擅自执行交易。

## 15m 信号、Hourly legs 与反向

- checkpoint/crossing 是幂等单位，不是“整场市场只允许一单”。有效的 10--13m
  crossing 可以叠加，且同一 condition 中 UP/DOWN 都可能分别产生订单；重复 crossing
  必须由 `attempt_key` 阻止。
- 14:00--15:00 是连续 60¢ 反转兜底，不是旧的固定 14m snapshot。不得把它改回单点
  检查，或与 10--13m monitor 混为同一条信号。
- Hourly 的 BTC 50m+53m/80¢ 加 55m/80¢ 兜底、ETH 47m+53m/80¢ 加
  56m/70¢ 兜底是独立入场腿；同一市场的 entry 决策应串行，但每个 BTC/ETH 市场只维护
  一份跨 leg 的策略持仓账本。兜底腿也是 snapshot 后首次 crossing，不是单点报价检查。
- 反向信号语义为“买新方向，同时平已确认的旧方向”。两笔 FAK 可并发提交，但 CLOB
  不提供原子性；已经发出的 SELL FAK 不能当成可撤回订单。
- 策略仓位按同一 condition 的两个 token 聚合，而非按虚构 lot 记录。反复反向时，只有
  最新方向的相反 token 保持待平；SELL 在途份额必须预留，避免重复卖出。旧方向的迟到
  BUY 成交应补平，最新方向的迟到 BUY 成交应保留。
- 持仓真值仅来自 CLOB User WS、且只归集本策略已知 `orderId` 的 `trade` 成交。不要把
  手工仓位、其他策略仓位或订单请求成功混入策略仓位。
- SELL FAK 必须签名价格下限：最新 Market WS `bestBid - 0.20`，最低 1¢。不得使用
  无下限市价卖出，也不得为极小小数尾差无限重试；尾差允许保留。
- 15m 与 Hourly 实盘启动必须在建立 User WS 前取得完整的 L2 凭证：优先使用完整的
  `POLYMARKET_API_KEY`、`POLYMARKET_API_SECRET`、`POLYMARKET_API_PASSPHRASE`，三项均空时在
  预热期由 V2 daemon 用已配置钱包先 derive、后才允许 create。凭证仅保留在进程内；取得失败时
  必须 fail-closed，不能降级为“按下单成功推定持仓”。
- 当前仓位控制器均为进程内状态；`crypto_15m_reversal_events` 和
  `crypto_hourly_reversal_events` 都只是追加式审计，**尚未实现重启后自动恢复策略仓位**。
  不要将审计表误称为持仓恢复机制。
- `manual_trading_control` 优先于自动 SELL。任何“反向平仓绕过人工接管”的设计都需要
  用户明确授权、单独开关与审计记录。

## 审计、数据与展示

- `max_price` 保留原始策略阈值；发生 FAK 重试时，实际重试价格只写 `retry_price`，
  不得覆盖原始信号。
- 审计必须保留信号、幂等 claim、交易所响应、错误和反向 SELL 事件。已获得交易所接受
  响应后的审计失败不得引发重复下单；在重试前无法写入重试审计时，应 fail closed，不能
  以一笔未留痕的额外订单换取成交机会。
- 数据库迁移必须兼容既有表和历史记录；展示/API 遇到旧列或旧策略键时应安全降级，
  不得在请求路径写交易审计或执行 DDL。

## 验证与交付

- 业务改动至少运行相关离线测试、`git diff --check`，并说明没有运行的测试及其原因。
  Node 版本须符合 `next/package.json` 的 engines 要求；测试使用内存或临时数据库。
- 真正部署前，在目标机确认 Node、`@polymarket/clob-client-v2`、SQLite 原生模块和
  `npm run polymarket:v2-preflight -- --credentials-only` 正常；不得在输出、测试或文档中泄露私钥、API key、
  secret、passphrase 或生产数据库内容。
- 交付说明必须区分“规范要求”“当前实现”“尚未完成”，并列出验证结果、生产影响和
  剩余缺口。
