建议把 Hermes 从“常驻自主 Agent”改成“按事件唤醒的交易分析器”。全天盯盘不该依赖 LLM 的上下文或记忆，而应由确定性的数据管道承担。

```text
市场 / 天气 / 外部数据
        ↓
[采集层：常驻、无 LLM]
CLOB 盘口/成交、Gamma 元数据、METAR/预报、时间与新鲜度
        ↓
[事件与状态层：持久化]
原始快照 + 特征 + 每城市/市场状态机 + 去重/冷却
        ↓
[Scout 信号引擎：规则/统计]
发现异常、交叉验证、质量门槛、候选排序
        ↓
[Alert Dispatcher]
只把达到标准的候选事件投递给 Hermes
        ↓
[Hermes：短会话、被动分析]
读取固定证据包 → 给出结构化判断/风险/所需验证
        ↓
通知人工；交易仍走独立、限额且需明确确认的执行网关
```

我会把替代 Hermes 的常驻部分命名为 `Scout`，但它不是另一个 Agent，而是三个普通服务：

- `Collectors`：持续采集并记录盘口、成交、气象报告和预报；每条数据都有来源时间、抓取时间、新鲜度。
- `Feature + Signal Engine`：以确定性规则产生候选。例如盘口跳变、价差/深度恶化、成交异常、天气实况与市场隐含结果的偏离、新 METAR 发布后的重估等。
- `Dispatcher`：去重、冷却、合并同一市场事件、按置信度和有效期排序；只有达到质量阈值才唤醒 Hermes。

核心原则是：**信号发现可以自动化，交易判断才使用模型，执行必须独立控制。**

你现在的天气 MCP 已经很适合成为 Hermes 的“只读证据入口”，但它文档中也明确缺少持续盘口历史、真实 CLOB bid/ask/深度、成交序列、观察计划保存、模拟决策保存和反馈学习。这些正是 Scout 应补齐的能力。不要让 Hermes 用聊天记录记住它们。

针对“记忆混乱”，建议彻底拆成三类，不共享自然语言长期记忆：

- **事实库**：追加式原始数据与标准化快照，不能由 Hermes 改写。
- **运行状态**：每个 `market × strategy` 的状态机，例如 `idle → watching → candidate → analyzed → cooled_down`。
- **研究知识**：人工审核后版本化的策略规则、城市经验与历史研究结论；不是聊天摘要。

每次投递给 Hermes 的输入应是一个不可变的 `analysis packet`，包含市场 ID、事件 ID、最新完整盘口、过去 N 分钟变化、流动性、新鲜度、气象证据、相关回测摘要、触发规则及反证。Hermes 输出也应限制为结构化结果，例如：

```json
{
  "verdict": "reject | watch | human_review",
  "confidence": 0.0,
  "evidence_for": [],
  "evidence_against": [],
  "data_gaps": [],
  "valid_until": "timestamp",
  "recommended_next_check": "timestamp"
}
```

我不建议用“多个 LLM Agent 互相盯盘”替代 Hermes：成本高、不可复现，且会把记忆问题扩散。更适合的组合是“确定性 Scout + 事件队列 + 短上下文 Hermes”。

落地顺序建议：

1. 先做真实 CLOB 盘口/深度/成交的持续采集和可追溯存储。  
2. 加入状态机、数据新鲜度与候选去重。  
3. 用少量可解释规则启动 Scout，并先只推送观察告警。  
4. Hermes 改为仅消费候选证据包，不能自行扫描、创建定时任务或扩展关注范围。  
5. 人工审核 Hermes 结论后，再迭代信号规则；执行权限保持关闭或强制显式确认。

对于单 VPS 的当前规模，不必一开始上 Kafka：`SQLite WAL/Postgres + append-only event 表 + 单独的 TypeScript worker + 持久化任务队列` 就足够。等多数据源、高频盘口或多机器部署时，再换 Redis Streams、NATS 或 Kafka。



Scout 适合采用“常驻事件驱动 Worker”，而不是另一个 Next.js API 或 Hermes Agent。

代码可以放在当前 `next/` 工程里，复用 TypeScript、城市配置、Polymarket 服务和数据库类型；但进程不能放在 `next-app` 这个 Next.js 服务里运行。

当前 `next-app` 只有 Web/API 职责，并且天气接口使用的是进程内短期缓存；它会重启、按请求运行，不适合持续采集与保存盯盘状态。Scout 应是同仓库、独立 PM2 进程：

```text
next/
  scout/
    collectors/       # CLOB WS/轮询、Gamma、METAR/预报
    features/         # 价格变化、盘口深度、报告变化等特征
    signals/          # 可解释规则与质量闸门
    runtime/          # 市场状态机、去重、冷却、重试
    repositories/     # Scout 独占的持久化读写
    types.ts
  scripts/
    scout-worker.ts   # 常驻进程入口
  app/api/
    scout/            # 只读：面板、告警、证据包
```

部署上是：

```text
PM2
├── next-app       # 前端和 API，只读展示 / 接 Hermes 查询
└── scout-worker   # 全天运行，采集、计算、生成候选事件
```

Hermes 不连接盘口、不自己轮询、不运行定时任务。它只在 `scout-worker` 写出一个合格候选后，被 Dispatcher 唤醒，并读取该候选对应的证据包。

建议第一版采用这个架构：

```text
CLOB WebSocket / API + Gamma + METAR
                ↓
      Scout collectors（持续采集）
                ↓
 SQLite 事件表 / 状态表 / 聚合表
                ↓
 Scout feature + rule engine
                ↓
 signal_candidates（去重、评分、过期时间）
                ↓
 Dispatcher → Hermes 分析 → 人工通知
```

单 VPS 下，不需要先加 Kafka 或 Redis。当前已经是 SQLite WAL，可以先用 SQLite，但要遵守两个边界：

- Scout 是高频市场数据和信号状态的唯一写入者；Next API 尽量只读。
- 不能把每次 WebSocket 原始变动无限写进同一张表。原始事件设短保留期，长期保存 1 分钟/5 分钟聚合、关键告警前后的证据窗口和最终分析结果。

Scout 的核心状态机按 `marketId` 维护即可：

```text
idle → watching → candidate → dispatched → analyzed → cooldown
```

其中 `candidate` 前必须全部通过质量门槛，例如：

- 盘口和气象数据都新鲜；
- 合约仍可交易；
- 有足够 bid/ask/深度，非仅 Gamma 显示价；
- 不是重复事件、不是短时间噪声；
- 有明确的触发原因与可回放证据。

你当前 [`next/ecosystem.config.js`](/Users/maxxie/Documents/Projects/Python/poly-lite/poly_data/next/ecosystem.config.js:1) 只启动 `next-app`，而 [`deploy.sh`](/Users/maxxie/Documents/Projects/Python/poly-lite/poly_data/deploy.sh:33) 也明确只保留该服务。因此真正实施时，需要显式新增 `scout-worker` 到 PM2 和部署白名单；不应偷偷塞进 Next 路由的 `setInterval`，也不应复活已退役的旧天气 Agent。

我建议第一期只做“观察模式”：Scout 写候选告警和证据包，Hermes 输出 `reject / watch / human_review`，不连接自动下单。这样先验证 Scout 的发现质量和误报率，再决定是否开放更进一步的动作。

我没太理解，这个Scout该怎么维护，例如，我现在只做4分及以上的这些城市，需要在很多情景下、规则下，触发Hermes去判断工作，我不道该怎么写呀。
还有那种例如，青岛触发了，告诉Herems去工作了，返回是通过，去下单了。那么下次青岛当天再触发信号，就别去通知了，或是通知也别和之前那一套流程一起了。

你不需要为“青岛一套、东京一套”分别写很多 Scout。正确做法是：

**一个通用 Scout 引擎 + 一份关注范围配置 + 一张“城市当日市场状态表”。**

现在 [`cities.ts`](/Users/maxxie/Documents/Projects/Python/poly-lite/poly_data/next/app/weather/cities.ts:1) 已有城市评分。按当前配置，`score >= 4` 的共有 13 个城市；这个评分只决定“是否纳入盯盘优先级”，不直接构成交易信号。

## 1. Scout 如何决定盯哪些城市

先配置一个统一的观察档案，而不是写死在 Hermes 提示词里：

```ts
const primaryWatchProfile = {
  cityFilter: { minimumExperienceScore: 4 },
  marketType: 'daily_temperature',
  enabled: true,

  qualityGates: {
    requireFreshMetar: true,
    requireFreshBook: true,
    requireTradableMarket: true,
    minimumLiquidityUsd: 200,
  },

  triggers: [
    'new_metar_report',
    'meaningful_price_move',
    'weather_market_disagreement',
    'scheduled_local_checkpoint',
  ],

  repeatPolicy: {
    afterReject: 'only_material_new_evidence',
    afterOrderSubmitted: 'suppress_entry_signals',
    afterPositionClosed: 'lock_until_next_market_day',
  },
}
```

这表示：Scout 每天自动筛出评分 4 分及以上的城市，持续采集数据；各类规则只负责提出“候选事件”，**不能直接叫 Hermes，也不能直接下单**。

例如：

- 新的一份 METAR 到了；
- 某温度档的真实盘口在 5 分钟内明显移动；
- 实况天气、预报和市场隐含温度明显冲突；
- 到达某城市本地的固定检查点。

这些都只是不同的“触发原因”。它们最终进入同一个候选池，由统一质量门槛和状态机处理。

## 2. 关键：按“市场日”锁状态，不是按城市永久锁

你担心的青岛重复通知，靠一条状态记录解决。键不能只是 `青岛`，而应是：

```text
cityId + localMarketDate + conditionId
```

例如：

```text
49:2026-09-20:<青岛当天 Polymarket conditionId>
```

建议状态如下：

| 状态 | 新触发如何处理 |
|---|---|
| `WATCHING` | 可创建候选，必要时交给 Hermes |
| `HERMES_PENDING` | 不重复通知；Hermes 正在处理 |
| `AWAITING_CONFIRMATION` | 不重复通知；等人工确认 |
| `ORDER_SUBMITTED` / `POSITION_OPEN` | 不再走“入场分析”；只进入持仓/风控监控 |
| `REJECTED_COOLDOWN` | 只有重大新证据才可再次分析 |
| `CLOSED_LOCKED` | 当日不再产生新入场信号，次日新市场重新开始 |

所以青岛的流程会是：

```text
09:55 Scout：新 METAR + 盘口条件满足
  → 状态 WATCHING
  → 创建候选 #1
  → 状态 HERMES_PENDING
  → Hermes 分析

10:00 Hermes：通过
  → 状态 AWAITING_CONFIRMATION
  → 人工确认后订单提交
  → 状态 ORDER_SUBMITTED / POSITION_OPEN

10:20 Scout：又检测到价格变化
  → 仍保存为原始观察事件
  → 发现当前已 POSITION_OPEN
  → 不再通知 Hermes 做入场判断
  → 可选：若触发风控规则，交给“持仓监控”流程
```

这里最重要的一点是：**后续信号不丢失，但不会与第一次入场流程混在一起。**  
它们被标注为 `suppressed_after_entry`，可供复盘，或仅作为持仓风险提示。

如果第一次 Hermes 拒绝：

```text
09:55 候选 #1 → Hermes reject
  → REJECTED_COOLDOWN

10:00 同一份 METAR、同一方向的小价格波动
  → 忽略，不再打扰 Hermes

11:00 新 METAR 出现，或报价跨越显著阈值，或温度结论发生变化
  → 创建候选 #2（证据版本不同）
  → 再次交给 Hermes
```

## 3. 规则怎么维护

规则分两层维护：

- **代码中的通用规则原语**：例如“新报告”“5 分钟价格变化”“盘口质量”“实况与市场偏差”。这些很少改。
- **配置中的阈值与启用范围**：哪些城市、哪个时间段、多少价格变化才算明显、什么情况下允许二次提醒。这些经常调整。

每个候选都要保存：

```text
ruleId
ruleVersion
cityId
conditionId
marketDate
direction / tokenId
evidenceFingerprint
triggeredAt
status
suppressionReason
```

`evidenceFingerprint` 可以由“METAR 报告时间 + 目标档位 + 价格区间 + 方向”组成，用来消除同一事件反复触发。

现有的订单幂等账本已经按 `clientOrderId` 防止重复订单；但它只覆盖“下单请求”。还需要新增 Scout 的“市场日状态表”和“候选事件表”，才能在更前面防止重复叫 Hermes。

另外，当前交易 MCP 本身要求明确确认才允许下单。因此第一版建议严格保持：

```text
Scout 候选 → Hermes 通过 → 通知你确认 → 独立下单网关
```

不要让“Hermes 通过”直接等价于下单。等你认可 Scout 的误报率、状态机和重复抑制都稳定后，再单独讨论是否授权任何自动执行。

最小可用版本只需先实现三种触发：`新 METAR`、`盘口价格/深度明显变化`、`固定本地时点检查`，并把“每城市每日最多一次入场流程”先锁死。这样就已经能解决你说的日常盯盘、重复提醒和记忆混乱问题。

========================================================================================================

这个方向是对的，而且今天的证据就在眼前。 我今天两次出错都不是判断错，而是"记忆里的东西和文件里的东西不一致"：

错误一：我说青岛卖一是 53¢、东京"离价差 18¢"——用的是我记的显示价，不是文件里的卖一
错误二：我以为"值班轮已暂停"，实际它每 15 分钟还在跑（我记的是我做过的事，不是系统现状）
两次都是同一个病：我在用"上下文里的印象"当事实，而不是每次都回文件里取


所以你的判断我完全同意：盯盘靠确定性管道，判断靠事件唤醒的分析器，LLM 不承担"记得行情"这件事。

一、分界线（谁负责什么）

确定性管道（Python，无 LLM，可重复、可校验）：
  取数（METAR / 交易所订单簿 / 看板）+ 落盘
  全部门槛计算（gates.py —— 已有）
  关注度档位、去重、冷却（state —— 已有）
  自检/心跳（Heartbeat —— 已有）
  账本 + 结算回填（ledger —— 已有）
  下单执行（给定"进/不进 + 价 + 量"就是机械执行 —— 已有）
  通知模板与去重（已有）

LLM（只在被叫到时出场）：
  「这个盘口到底在说什么」——两档互抢、价格站住还是虚晃
  「值不值得等下一报」
  反方与风险叙述（如果我错了会错在哪、亏多少）
  你手动问我的任何问题


二、唤醒事件的清单（我建议七类）

A 报点前 N 分钟：某城即将出决定性读数（事件带该格历史统计 + 当前买卖价）
B 读数刷新当日高：方向类事件
C 价格跨关键位：过线 / 跌回线下 / 触 85¢ 上限 / 触你的成本线
D 我的单有结果：成交 / 被拒 / 到期作废（带订单号、成交价量）
E 持仓关键变化：读数超你持的档、≤5¢、≥95¢、跌破成本 5¢
F 结算完成：城/档/输赢/盈亏 → 用于回填账本
G 管道自身异常：接口挂、数据脏、超过 X 分钟没更新
＋ 手动：你直接问我


三、每个事件必须自带这些字段（关键——这样我不需要任何记忆）

时间戳（北京 + 当地）｜城 / 档 / token
读数、当日高、最新报时刻、报点节奏
买一 / 卖一 + 挂单量（交易所真实盘口）
该格统计：命中率 / 期望 / 平时进场价（60 天 + 30 天）
阈值线、85¢ 上限、你的成本（若持仓）
我是否已持有该档 / 今天下过哪些单
管道健康标记（数据是否新鲜、有无异常）
触发原因（一句话："为什么叫醒你"）


有了这份事件，我的正确输出是：结论三选一（进 / 不进 / 等价）+ 有效期 + 建议价与量 + 反方一句 + 一行账本。

四、我这边要立的一条硬纪律（不靠你改造也该守）

任何断言（价格、持仓、系统状态）必须先读文件或查接口，再开口；
不许用"我记得"开头的结论。拿不到就直说拿不到。


五、要砍掉/降级的

停：全天自主发现机会、定时播报、Trader 的"方向出来了/定案"这类主动通知
留：确定性管道 + 事件总线 + 账本（+ 你要不要我还能下单，这个你定）
降：每日复盘（LLM）→ 只在账本出现异常或你问的时候才做


如果你愿意，我可以把上面这份写成一份《事件接口规范》文档（不改系统、只是纸面），你改造时照着定 payload 字段就行 —— 你说一句我就写。