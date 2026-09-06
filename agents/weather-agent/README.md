# Weather Agent

按天气分析任务启动的独立 Python 服务，例如“KDAL 当地今天最高温是否严格 >35℃”。
程序根据已配置机场组织证据与调查；METAR/TAF 是证据来源，不是业务任务入口。当前覆盖：

- `ZBAA`：北京首都国际机场
- `ZHHH`：武汉天河国际机场
- `ZUUU`：成都双流国际机场
- `ZUCK`：重庆江北国际机场
- `ZSPD`：上海浦东国际机场
- `ZSQD`：青岛胶东国际机场
- `RKSI`：首尔仁川国际机场
- `RKPK`：釜山金海国际机场
- `UUWW`：莫斯科伏努科沃国际机场
- `LLBG`：特拉维夫本-古里安国际机场
- `FACT`：开普敦国际机场
- `SAEZ`：布宜诺斯艾利斯埃塞萨/米尼斯特罗·皮斯塔里尼国际机场
- `LEMD`：马德里阿道弗·苏亚雷斯马德里-巴拉哈斯机场
- `KDAL`：达拉斯爱田机场（Dallas Love Field，结算站不是KDFW）
- `SBGR`：圣保罗/瓜鲁柳斯国际机场（São Paulo/Guarulhos，Polymarket结算站）

## 公共协议与接入规范

当前内部分析升级为 `scientific-case-file-v10` / `scientific-threshold-debate-v10`：
先进行不看阈值和TAF数值的物理初诊，由Python执行一次有界补查，再完成原有科学
案卷与双侧裁决。任务输入及 `YES/NO/WAIT` 输出不变；审计新增具体气象事实、补查
记录和阈值论证。可选ECMWF背景场默认关闭，真实来源与新版预测效果尚未验收。
详情见[V10气象调查改造](docs/research-v10.md)，其中区分当前实现、离线验证和
尚未完成的校准、持续调度及生产准入能力。

`/weather-agent` 手动分析支持 Flash（原 `[llm]` 通道）与腾讯 Pro（独立 `[tencent_pro]` 配置）两个按钮。请求增加可选 `model_profile: flash | tencent_pro`，省略时沿用原通道；机场、日期、严格阈值、取证和发布协议不变。Pro 使用企业版 `https://tokenhub.tencentmaas.com/plan/v3` 与 `deepseek-v4-pro`；密钥只保存在服务端。模型选择传入整条文本分析链，视觉保持原配置。未配置 Pro 明确拒绝，不回退到其他模型。任务持久化所选通道，同一 request_id 不允许切换通道；旧记录兼容原通道。自动交易调用继续默认原通道，不能通过切换模型绕过自动调查限额。配置示例见 `config/weather-agent.example.toml`。本地仅离线验证，未调用真实付费模型。

### 失败诊断与重试预算

DeepSeek 输出校验失败时，SDK 可能主动替换异常并清除 cause。兼容层会在替换之前额外执行仅用于诊断的同口径校验，通过每次模型尝试独立的收集器保存脱敏字段路径、校验类型和字符数；子任务共享收集器，不同机场任务互相隔离。SDK 原校验仍决定成功/失败，不修补模型答案，不保存原始输出，也不关闭 SDK 脱敏。若没有捕获到更具体信息，SDK 的脱敏错误标为 `sdk_error_details_redacted`，不能据此断言某一种输出契约错误。历史记录无法补回未保存的信息。

规范要求：失败保留审计，不映射为 NO，不放宽证据或引用校验，不通过新建任务来自动恢复失败阶段。

当前实现：失败审计的 `failure_details` 保存脱敏后的异常链摘要；结构化输出错误保存分类及可获得的 Pydantic 字段路径/错误类型，不保存原始模型响应和校验输入。模型阶段在重试边界失败时记录模型名及 `model_operation_attempts / limit`；HTTP 错误记录可获得的状态码。工具记录新增可选 `error_details`，直接异常和 OptionalEvidenceProvider 返回的失败证据均可显示具体说明；旧记录缺少该字段时按空列表读取。API 主任务仍返回通用错误，详情通过原鉴权失败审计入口读取，页面显示这些诊断。

物理初诊、最终调查器、每一侧研究员及 Manager 各自使用一份 `stage_max_attempts` 总预算（默认 3），传输恢复和输出修正共享次数。共享 OpenAIWeatherAnalyst 客户端固定 `max_retries=0`，不再叠加配置中的底层 SDK 重试；其他客户端不由此改变。次数表示模型操作调用次数，不是 token 数或费用统计。重试沿用该阶段冻结输入，不重新采集整轮证据。达到预算后失败，不自动重跑整套任务。若第一次传输恢复已用掉两次额度，后续业务校验失败也不会获得额外修正额度。

尚未完成：历史失败记录无法补回当时丢弃的信息；真实 GOES/模型供应商故障仍需新审计定位。本次没有供应商全局熔断、跨任务模型费用统计或人工断点续跑接口，也未部署线上或进行付费验收。

自动入场调用的费用保护：`request_id` 以 `model-entry:` 开头的请求，同机场、机场当地日期、严格阈值只允许创建一个任务，所有历史状态均计入。服务端在 SQLite 事务内执行；新的请求 ID 返回 HTTP 409 / `AUTOMATIC_ENTRY_TASK_ALREADY_EXISTS`，不调度模型。相同 ID 仍返回原任务供恢复和查询。此限制仅收紧交易循环的自动调用权限，人工科学调查仍可显式提交独立多轮任务；天气决策与发布协议不变。详见[费用保护说明](../../next/docs/weather-entry-review-cost-guard.md)。

新增机场、迁移机场或调整工作流前，先读
[机场接入与公共分析契约](docs/airport-onboarding.md) 和
[仓库 AGENTS.md](../../AGENTS.md)。契约固定任务驱动的公共流程，机场差异通过
身份、证据策略和气候机制配置表达；详细文档包含代码入口、验收清单和交付模板。

目标是所有支持机场复用同一科学阈值链，当前迁移状态如下，不能将目标误认为已经实现：

| 机场 | 当前正式 `analyze` 架构 | 迁移状态 |
| --- | --- | --- |
| ZBAA | `scientific_threshold_debate`，必须传 `--threshold-c` | 已使用 Investigator → CaseFile → 双侧研究 → Manager |
| ZHHH | `scientific_threshold_debate`，zhhh-v5，必须传 `--threshold-c` | 公共链和真实天气来源已验证；当前模型端点尚未通过生产能力检查；[迁入记录](docs/zhhh-migration.md) |
| ZUUU | `scientific_threshold_debate`，zuuu-v4，必须传 `--threshold-c` | 公共链及点位/区域JAXA已验证；视觉与完整模型链尚未生产验收；[接入记录](docs/zuuu-onboarding.md) |
| ZUCK | `scientific_threshold_debate`，zuck-v4，必须传 `--threshold-c` | 公共链及点位/区域JAXA已验证；视觉与完整模型链尚未生产验收；[接入记录](docs/zuck-onboarding.md) |
| ZSPD | `scientific_threshold_debate`，zspd-v2，必须传 `--threshold-c` | 公共链及真实航空/点位/区域JAXA已验证；付费视觉与完整模型链尚未生产验收；[接入记录](docs/zspd-onboarding.md) |
| ZSQD | `scientific_threshold_debate`，zsqd-v2，必须传 `--threshold-c` | 公共链及真实航空/点位/区域JAXA已验证；付费视觉与完整模型链尚未生产验收；[接入记录](docs/zsqd-onboarding.md) |
| RKSI | `scientific_threshold_debate`，rksi-v2，必须传 `--threshold-c` | 公共链及真实航空/点位/区域JAXA已验证；付费视觉与完整模型链尚未生产验收；[接入记录](docs/rksi-onboarding.md) |
| RKPK | `scientific_threshold_debate`，rkpk-v1，必须传 `--threshold-c` | `SHADOW_ONLY`；公共链及真实航空/点位/区域JAXA已验证，付费模型与无前视效果尚未验收；[接入记录](docs/rkpk-onboarding.md) |
| UUWW | `scientific_threshold_debate`，uuww-v1，必须传 `--threshold-c` | `SHADOW_ONLY`；公共链及真实航空/Meteosat来源已验证，冬季关键证据、付费模型与无前视增量效果尚未验收；[接入记录](docs/uuww-onboarding.md) |
| LLBG | `scientific_threshold_debate`，llbg-v1，必须传 `--threshold-c` | `SHADOW_ONLY`；公共链及真实航空/Meteosat来源已验证，付费模型与无前视增量效果尚未验收；[接入记录](docs/llbg-onboarding.md) |
| FACT | `scientific_threshold_debate`，fact-v1，必须传 `--threshold-c` | `SHADOW_ONLY`；公共链及真实航空/Meteosat/市场来源已验证，付费模型与无前视增量效果尚未验收；[接入记录](docs/fact-onboarding.md) |
| SAEZ | `scientific_threshold_debate`，saez-v1，必须传 `--threshold-c` | `SHADOW_ONLY`；公共链与模型能力探针通过；完整任务分别因GOES缺口正确`WAIT`、因模型无效JSON失败，来源/模型稳定性、时延与无前视效果尚未验收；[接入记录](docs/saez-onboarding.md) |
| SBGR | `scientific_threshold_debate`，sbgr-v4，必须传 `--threshold-c` | 已接入相同公共链并通过离线验收；[迁入记录](docs/sbgr-migration.md) |
| LEMD | `scientific_threshold_debate`，lemd-v6，必须传 `--threshold-c` | 公共链、真实白天来源、DeepSeek视觉及完整模型链已验收；[迁入记录](docs/lemd-migration.md) |
| KDAL | `scientific_threshold_debate`，kdal-v4，必须传 `--threshold-c` | 已接入相同公共链并通过离线验收；[迁入记录](docs/kdal-migration.md) |
| 未配置机场 | 拒绝 `unsupported station` | 不自动猜测机场事实或创建策略 |

成都、重庆、上海、青岛、首尔、釜山、莫斯科、特拉维夫、开普敦、布宜诺斯艾利斯接入序列现已完成。釜山、莫斯科、特拉维夫、开普敦与布宜诺斯艾利斯当前仅限影子运行；新增机场仍须按
[机场接入与公共分析契约](docs/airport-onboarding.md)逐站验收，不能仅加白名单。

当前 CLI 使用站点参数和实际调用时刻，尚无通用自然语言任务解析或任意日期的
`analyze` 接口。任务状态、旧入口和评价闭环的已知差异详见接入契约。
文档约束不会自动切换现有机场架构或替代代码验收。

## V1 目标

Weather Agent 不负责重新发明天气数据和最高温模型。它在现有数据与模型之上，针对
一次输入的严格大于阈值任务（例如“ZBAA今日是否 >29℃”，需要METAR至少报30℃）判断：

- 当日升温路径更接近正常、偏冷、偏热，还是暂时不可判断；
- 当前处于持续升温、停滞、恢复或接近封顶阶段；
- 哪种天气机制最能解释当前偏离；
- 哪些新证据会推翻当前判断。

V1 不做自动交易，不接受尚未配置的机场，也不允许 Agent 自动修改生产策略。

## 总体边界

```text
结构化天气任务：机场 + 当地日期 + 严格阈值与观测口径
      ↓
Python 解析任务、加载 Station Profile
      ↓
Python 根据机场策略和运行配置选择工具、必需证据与预算
      ↓
采集基础观测 / 并行预取配置来源，建立证据账本与确定性特征
      ↓
物理初诊 → Python一次有界补查 → Scientific Investigator 检验竞争假设并选择同站相似日
      ↓
Python只揭示入选相似日的后续轨迹，并生成今日/历史同截点差异
      ↓
冻结最终 Evidence 与中立 CaseFile
      ↓
超过/不超过阈值 Scenario Researchers 并行立论
      ↓
Threshold Decision Manager 裁决天气建议
      ↓
Python 质量检查
      ↓
保存 Weather Signal、决策轨迹与 Airport-Day 状态
      ↓
按同口径核验日终结果，回放和评估
```

这是公共目标流程；ZBAA、ZHHH、ZUUU、ZUCK、ZSPD、ZSQD、RKSI、RKPK、UUWW、LLBG、FACT、SAEZ、LEMD、SBGR、KDAL已接入主分析链，其余机场及阈值评价仍按上述迁移状态推进。
手动调用和 `shadow-tick` 都只是启动任务的方式，投资分析是独立下游。

基本原则：

1. Python 负责数据、时间校验和确定性计算。
2. Agents SDK 负责机制分析和必要的附加调查。
3. 一个 Weather Agent 服务多个机场，机场差异由版本化分析策略表达。
4. 业务状态保存在自己的数据库，不依赖 Agent 会话作为事实来源。
5. 准确度优先；证据不足时允许输出不可判断。
6. 新经验先进入案例与回测，验证后才能升级生产策略。

## 当前已经实现

- 安装并直接使用 `openai-agents==0.22.0`；
- 用 SDK 的 `Agent`、`Runner`、`function_tool` 和结构化 `output_type` 实现分析适配器；正式调查分为无采集Tool的物理初诊与最终调查，中间由Python执行一次有界补查，动态调试入口仍可使用有界Tool；
- ZBAA、ZHHH、ZUUU、ZUCK、ZSPD、ZSQD、RKSI、RKPK、UUWW、LLBG、FACT、SAEZ、LEMD、SBGR、KDAL启用代码固定的`scientific_threshold_debate`架构：科学调查Agent先把原始
  证据整理为程序中立、结构化、冻结的`InvestigationCaseFile`；CaseFile V10同时保留
  正常波动、限温、增温和观测/数据质量四类竞争假设，以及可选的同站近期相似日选择；
- CaseFile V10允许`causal_conclusion_status=UNRESOLVED`且因果链为空，不再为了填满
  结构化输出而强迫模型编写原因；
- 正式科学链可从AWC分段抓取最近10个同站当地日，Python在相同当地时刻截断路径并
  召回最多5个候选，Investigator最多选择2个或明确没有可靠相似日；候选阶段不会向
  模型暴露截点后的温度、最终最高温或是否跨过阈值；
- 相似日选择冻结后，Python从已归档原始METAR中揭示且只揭示入选日的后续温度轨迹、
  最终报告最高温、剩余升温和观测完整性告警；两侧研究员将其作为条件历史背景，
  不得将一两个样本当作今日直接证据或校准概率；
- Python同时生成今日与各入选日在同一当地截点的温度路径误差、最新温度、累计升幅、
  近期斜率、停滞时长、露点差及风场差异；历史云、辐射等尚未接入时明确标为
  不可比较。两侧研究员及Manager必须给出`APPLICABLE`、`PARTIALLY_APPLICABLE`、
  `NOT_APPLICABLE`或`UNAVAILABLE`及理由，不能只引用相似日结果而不说明能否外推；
- 当`analog_historical_taf=true`时，选择冻结后最多查询两个入选日同一当地截点的AWC
  历史TAF，并与今天截点前可获得的TAF比较剩余当地日风险代码和可选TX温度组；查询
  按截点缓存，失败会留下`PARTIAL/UNAVAILABLE`和限制项，不把TAF缺失解释成好天气；
- Python进一步把入选日剩余升温投影到今天最新温度，形成与严格阈值无关的经验最高温
  走廊（冷封顶、主要区间与偏热突破界），写入CaseFile供Manager定位严格阈值落在
  哪个历史边界附近；它是条件历史区间而非校准概率，不能单独支撑跨越结论；
- `EXCEEDS_THRESHOLD`与`DOES_NOT_EXCEED_THRESHOLD`研究员只读取同一CaseFile，
  不直接重解释原始卫星图或各自挑选原始数据；
- 两侧情景必须列出直接证据、必要未来条件、最强反证与可观测失效条件；研究员
  不输出最终投票，只有Threshold Decision Manager输出天气建议；
- 阈值语义固定为严格`>`：`>29℃`要求本站当日有效METAR至少一次报告`30℃`；
- ZBAA、ZHHH、ZUUU、ZUCK、ZSPD、ZSQD、RKSI、RKPK、UUWW、LLBG、FACT、SAEZ、LEMD、KDAL、SBGR独立、版本化的JSON策略配置；
- LEMD独立策略：午后延迟峰值、干燥边界层
  支持、风向/露点突变监视、EUMETSAT Meteosat区域云图，以及对Himawari
  亚太覆盖范围的显式排除；
- LEMD从`lemd-v5`起复用公共科学阈值链；保留Meteosat和晚峰机制，并在
  云雨、对流或边界风险日要求视觉语义成功，不引入北京专属CLOT/SWR门槛；
- KDAL独立策略：午后峰值、强辐射与混合层、
  干湿气团转换、干线/冷池/阵风锋风险、NOAA GOES-East区域云图和KFWS雷达；
- KDAL从`kdal-v4`起复用公共科学阈值链；保留GOES-East和KFWS雷达证据门槛，
  风险日要求卫星与雷达视觉语义成功、稳定日允许无视觉语义的条件门槛，不引入
  北京专属的JAXA CLOT/SWR要求；
- SBGR独立策略：午后峰值、北到西北暖干内陆气流、
  东到东南海洋回流、午后对流/冷池风险、GOES-East云图和周边机场传播验证；
- SBGR从`sbgr-v3`起复用公共科学阈值链；保留风险日必须成功识云、稳定日允许
  无视觉语义的条件门槛，不引入北京专属的JAXA CLOT/SWR要求，也不虚构巴西雷达源；
- ZHHH从`zhhh-v2`起复用公共科学阈值链；按武汉高湿、对流和降水后升温机制要求
  本站METAR/TAF、定量CLOT/SWR、Himawari区域图与视觉语义和太阳窗口；
- ZUUU从`zuuu-v1`起直接使用公共科学阈值链；重点检验盆地低云/逆温消散、连续
  云隙短波、湿地表和午后对流；
- ZUCK从`zuck-v1`起直接使用公共科学阈值链；重点检验盆地高湿、山地云再生、河谷风、
  云隙短波和午后对流；
- ZSPD从`zspd-v1`起直接使用公共科学阈值链；重点检验东海海风与海风锋、本站风温湿
  响应、低云雾消散、连续短波以及梅雨或对流过程；
- ZSQD从`zsqd-v1`起直接使用公共科学阈值链；重点检验黄海冷湿平流、海风锋、海雾
  与低云消散、连续短波、大陆气流和对流中断；2021-08-12以前的同站号流亭资料不得
  直接并入胶东机场历史基线；
- RKSI从`rksi-v1`起直接使用公共科学阈值链；重点检验黄海海洋边界层、本站风温湿
  响应、沿海/海雾、连续短波、东亚季风和天气尺度锋面；
- RKPK从`rkpk-v1`起以`SHADOW_ONLY`接入公共科学阈值链；重点检验三面地形与南侧
  海洋开口、季节性峰值窗口、海雾低云、西南侧云雨和夏季冷池后的恢复；
- UUWW从`uuww-v1`起以`SHADOW_ONLY`接入公共科学阈值链；使用Meteosat而非
  Himawari，按季节区分太阳升温与日落后平流增温，并明确保留NWP平流和积雪资料缺口；
- LLBG从`llbg-v1`起以`SHADOW_ONLY`接入公共科学阈值链；重点检验地中海海风到站、
  春季干热离岸气流、清晨低云消散、冬季锋面和异常单报的结算风险；
- FACT从`fact-v1`起以`SHADOW_ONLY`接入公共科学阈值链；重点检验Cape Flats强南至
  东南风、海洋边界层、离岸热事件、冬季冷锋和低云消散；
- SAEZ从`saez-v1`起以`SHADOW_ONLY`接入公共科学阈值链；重点检验Río de la Plata
  海风锋、Pampero冷锋、Sudestada冷湿气流、低云雾和降水/冷池后的恢复；
- `EvidencePackage` 的冻结时刻和无前视校验；
- 模型提案与正式 `WeatherSignal` 分离；
- Python 校验证据 ID、最低证据组和信号发布资格；正式方向性信号必须引用当日
  观测、观测派生、遥感或区域实况证据；
- 科学阈值任务内部生成完整`TaskDecisionReport`用于审计；外部调用方只接收
  `decision=YES/NO/WAIT`、`confidence`和简要`reason`。WAIT表示证据不足或暂不建议
  作出方向判断，绝不把弃权或故障伪装成NO；
- 调用方可传`--request-id`，该关联ID随任务、报告和SQLite审计记录返回；内部完整
  Evidence、CaseFile和辩论轨迹继续保存，但Next.js无需解析这些对象才能取得主答案；
- SQLite 保存 append-only 信号和机场日最新状态；
- 普通 Python 应用服务串起证据、Agent、校验和持久化；
- Aviation Weather Center 的 METAR/TAF 异步 JSON 采集与标准化；
- 原始报文、完整上游 JSON、首次/末次获取时间的 SQLite 归档；
- 按 `as_of` 排除当时尚未发布的航空报文；
- 从当日 METAR 时序确定性计算近期升温斜率、平台时长、累计升温、观测间隔、
  低云代理和降水标记，不让 LLM 自行做时序算术；CAVOK、NSC及空云层列表保持
  “总云量未知”，不得转换成零云量或晴空辐射支持；
- JAXA Himawari Monitor 10分钟点位时间序列：卫星短波辐射（SWR）与云光学厚度
  （CLOT），通过HTTP数据接口获取，不使用Browser截图；
- 对JAXA产品采用保守的20分钟可用延迟，并将缺测与负填充值作为缺测处理；
- 独立的Polymarket只读市场组件：按站点当地日期发现城市最高温事件，读取每个
  Yes/No token的CLOB最优买卖价、挂单量、点差和最小订单参数，并追加归档到
  weather-agent自己的SQLite；不依赖Next.js服务；
- KDAL机制驱动的影子概率层仍可对调用方显式提供的冻结分布做研究性敏感度分析；
  影子结果固定标记为未校准、不可执行，供回放验证而不是直接下注；
- ZBAA太阳高度、日出/日落、剩余强辐射和有效升温分钟数；
- ZBAA正式`analyze`已使用科学调查：先冻结本站METAR/TAF，再并行采集
  JAXA点位SWR/CLOT和区域卫星/视觉，随后由Investigator形成中立案卷；
- 当前站点已配置的外部证据由Python在调查前并行预取并对失败来源执行一次工作流级
  有界重试；模型负责判断证据相关性、比较竞争假设，不操作正式链的数据采集工具；
- 仅有来源错误、空结果或未返回声明来源组的采集记为失败，允许Python在预算内补采；
  多轮分别返回互补来源组时按累计账本判断完成；重复返回的相同证据只保存一次，
  同ID不同内容仍拒绝覆盖；
- 正式科学阈值任务由Python生成`ThresholdTaskIdentity`，绑定调查ID、机场、当地日期、
  `as_of`、严格阈值口径和站点策略版本；同一冻结时刻的不同阈值分别保存任务、信号、
  调查和裁决轨迹，机场日物理证据与冷暖路径状态仍可复用；
- 每份正式报告保存与阈值无关的`physical_evidence_fingerprint`；相同机场、当地日、
  策略版本和物理证据指纹下，Python阻止较高阈值比较低阈值更容易超过的逆序结果
  发布，并记录`THRESHOLD_MONOTONICITY_CONFLICT`供审计；
- 阈值上下文分别保存当日最高与当前温度：剩余升温从当前温度计算，已跨越则为零，
  当前温度未知且尚未跨越时保持未知；
- Investigator输出通过证据ID校验后，Python把替代解释写入假设账本；模型不再调用
  “记录假设”工具，因此不会因格式错误产生无意义的失败工具轮次；
- 调查输入直接携带证据ID/来源组/摘要索引和工具目录，不再让模型先调用“列出工具”
  才知道已有材料；只有需要原始字段时才调用按来源组检查工具；
- 完整阈值链输出逐阶段耗时，向stderr发送阶段和单工具结构化事件，并对每阶段设置硬超时；
- `shadow-tick`按机场当地时间运行冻结快照，并用SQLite原子抢占和去重；失败任务及
  超过30分钟的僵死任务可重试，已成功时点不会重复调用模型；
- 追加式原始证据账本；每次新增证据后重新生成实时确定性派生快照，避免新调查
  继续使用旧的卫星状态；
- 保存调查ID、初始/最终证据、物理假设、工具成功/失败/跳过记录和未解决问题，
  为后续城市案例学习提供可审计素材；
- Investigator面向模型采用四个固定竞争假设槽位，假设ID/类别由Python生成，冲突的
  因果强度由Python保守降级；模型输出仍不合法时，失败审计保存稳定错误码和具体
  校验问题，便于区分供应商缺测、模型协议失败和工作流故障；
- 正式科学链成功时，任务、信号、证据、裁决、机场日状态和调查轨迹在同一SQLite
  事务提交；采集、调查、辩论或持久化失败时不发布信号，并单独保存失败阶段、错误
  类型和当时已取得的证据目录；
- 离线单元/集成测试，不消耗模型 API。

当前 ZBAA、ZHHH、ZUUU、ZUCK、ZSPD、ZSQD、RKSI、RKPK、UUWW、LLBG、FACT、SAEZ、LEMD、SBGR、KDAL 正式科学阈值调用链：

```text
ScientificThresholdWorkflowService
  ├─ ThresholdTaskIdentity             # 绑定调查ID、机场当地日、as_of、严格GT与策略
  ├─ EvidenceProvider.collect()        # 初始只冻结基础航空证据
  ├─ InvestigationSession              # 追加式账本和工具预算
  ├─ configured_evidence_prefetch      # Python 并行预取配置来源
  ├─ Scientific Weather Investigator   # 只读冻结证据并形成中立CaseFile
  ├─ Threshold Scenario Researchers    # 严格超过/不超过并行情景
  ├─ Threshold Decision Manager        # 只做天气阈值建议
  ├─ validate_proposal()               # 确定性 Python 规则
  └─ SQLiteWeatherRepository.save()    # 信号、证据、案卷、辩论轨迹和业务状态
```

正式科学链的调查轨迹由同一次 `SQLiteWeatherRepository.save()` 原子保存；独立
`save_investigation()`只用于失败审计和旧调试入口。
旧SQLite中的裁决轨迹表会在仓库初始化时保留记录并迁移到任务感知的新结构；旧记录
只填充原记录能够确定的身份字段，不伪造缺失的历史任务信息。

## 本地运行

先复制并编辑本地配置：

```bash
cp config/weather-agent.example.toml config/weather-agent.local.toml
```

CC API若兼容OpenAI Chat Completions，配置如下：

```toml
[llm]
provider = "openai_compatible"
api_mode = "chat_completions"
base_url = "https://api-direct.ccapi.us/v1"
api_key = "你的CC密钥"
model = "gpt-5.5"
# 对推理模型可显式限制首轮延迟和输出规模；不填则使用供应商默认值。
# reasoning_effort = "low"
# max_output_tokens = 12000
timeout_seconds = 180.0
max_retries = 2
max_turns = 6
tracing_enabled = false
user_agent = "weather-agent/0.1"

[weather]
database = "weather.sqlite3"
metar_hours = 18
recent_metar_analogs = true
analog_metar_history_days = 10
analog_metar_candidate_limit = 5
analog_historical_taf = true
analog_metar_chunk_hours = 72
investigation_tool_budget = 6
workflow_stage_timeout_seconds = 360.0
himawari = true
himawari_region = true
himawari_region_lookback_minutes = 60
himawari_region_zoom = 5
himawari_region_tile_radius = 1
artifact_directory = "weather-artifacts"
```

当前仓库按私有仓库使用方式保留 `weather-agent.local.toml`。普通短请求可使用
`https://ccapi.us/v1`；Weather Agent属于长输入和工具调用任务，按CCPAI文档使用
`https://api-direct.ccapi.us/v1`。当前采用已验证的 `chat_completions` 和
`gpt-5.5`。`user_agent` 用于避免网关误拦截OpenAI SDK默认请求标识。

DeepSeek官方接口必须使用Responses模式，因为本服务的结构化Agent依赖
`json_schema`，而DeepSeek Chat Completions目前只提供`json_object`。密钥可以直接放在
`[llm].api_key`，也可以放在独立的`[deepseek]`段；连接到官方DeepSeek端点时，后者
优先，便于本地保留多个供应商凭据：

```toml
[llm]
provider = "openai_compatible"
api_mode = "responses"
base_url = "https://api.deepseek.com"
model = "deepseek-v4-flash"
# none关闭思考并节省长工具链输出预算；复杂任务可改为low并相应提高上限。
reasoning_effort = "none"
max_output_tokens = 12000
timeout_seconds = 180.0
max_retries = 2
max_turns = 8
tracing_enabled = false

[deepseek]
api_key = "你的DeepSeek密钥"

[vision]
enabled = true
inherit_llm_connection = true
model = "deepseek-v4-flash-vision-exp"
reasoning_effort = "low"
max_output_tokens = 4096
image_detail = "low"
```

DeepSeek Responses接受`none/minimal/low/medium/high/xhigh/max`；其中`none`关闭思考，
且`max_output_tokens`同时包含可见输出和推理token。官方端点若配置`chat_completions`，
或给已启用的视觉链使用非视觉模型，配置加载会直接拒绝，避免等到正式任务中途才失败。

```bash
cd agents/weather-agent
python3.11 -m venv .venv
.venv/bin/python -m pip install -e '.[dev]'
.venv/bin/pytest -q
.venv/bin/weather-agent --config config/weather-agent.local.toml sdk-check --station ZBAA
.venv/bin/weather-agent --config config/weather-agent.local.toml model-check --station ZBAA
.venv/bin/weather-agent profile --station ZHHH
.venv/bin/weather-agent fetch --station ZBAA --hours 6 --database weather.sqlite3
.venv/bin/weather-agent fetch --station ZHHH --no-himawari
.venv/bin/weather-agent --config config/weather-agent.local.toml satellite-fetch \
  --station ZBAA --lookback-minutes 60 --zoom 5
.venv/bin/weather-agent --config config/weather-agent.local.toml analyze \
  --station ZBAA --threshold-c 29 --vision
.venv/bin/weather-agent --config config/weather-agent.local.toml shadow-tick \
  --station ZBAA --threshold-c 29 --local-time 08:00 --local-time 09:00 \
  --local-time 10:00 --local-time 11:00 --local-time 12:00 --vision
.venv/bin/weather-agent --config config/weather-agent.local.toml market-fetch \
  --station KDAL --local-date 2026-08-28 --database weather.sqlite3
.venv/bin/weather-agent --config config/weather-agent.local.toml replay \
  --station KDAL --local-date 2026-08-28 --settled-high-f 100 \
  --settlement-source "verified Polymarket resolution source" --database weather.sqlite3
.venv/bin/weather-agent --config config/weather-agent.local.toml replay-summary \
  --station KDAL --database weather.sqlite3
.venv/bin/weather-agent --config config/weather-agent.local.toml investigate \
  --station ZBAA --tool-budget 4
.venv/bin/weather-agent status --station ZBAA --database weather.sqlite3
```

## HTTP任务接口

生产调用方不需要执行CLI或理解内部多个Agent。启动薄HTTP外壳后，Next.js只提交一个
结构化天气任务，再按`task_id`读取结果：

```bash
.venv/bin/weather-agent --config config/weather-agent.local.toml serve
```

默认监听`127.0.0.1:8088`。同机调用可以保持无鉴权；一旦将`api.host`设为非回环
地址，配置校验会强制要求`api.api_key`，调用方使用
`Authorization: Bearer <api_key>`。`GET /healthz`只表示HTTP进程可访问，不表示供应商、
视觉模型或某个机场的正式证据已经就绪。

### 生产进程

本仓库的生产服务器已经用PM2管理Next.js和后台Worker，因此Weather Agent也由同一份
`next/ecosystem.config.js`直接启动，不另建systemd服务。它仍是独立的Python进程，使用
`agents/weather-agent/.venv-production`保存自己的依赖，并读取现有
`config/weather-agent.local.toml`：

```text
PM2 weather-agent
  -> .venv-production/bin/python -m weather_agent.cli
  -> --config config/weather-agent.local.toml serve
  -> 127.0.0.1:8088
```

日常仍只执行仓库根目录的`deploy.sh`。首次部署会自动创建该运行环境并安装依赖；以后
只有`pyproject.toml`变化时才更新依赖，普通Python代码更新通过editable安装直接生效。
部署脚本在保存PM2进程列表前检查`GET http://127.0.0.1:8088/healthz`。该检查不会调用
模型或供应商接口。日志由PM2写入`/var/log/poly-lite/weather-agent.log`和
`/var/log/poly-lite/weather-agent-error.log`。

提交严格阈值任务：

```http
POST /v1/weather/tasks
Content-Type: application/json

{
  "request_id": "nextjs-zbaa-20260901-gt29",
  "station": "ZBAA",
  "threshold_c": 29
}
```

首次提交返回`202 Accepted`和一个持久化任务资源，例如：

```json
{
  "task_id": "f7be9a50-93e3-4dc7-95cc-e13204b31176",
  "request_id": "nextjs-zbaa-20260901-gt29",
  "station": "ZBAA",
  "threshold_c": 29.0,
  "status": "QUEUED",
  "created_at": "2026-09-01T03:00:00Z",
  "started_at": null,
  "completed_at": null,
  "decision": null,
  "confidence": null,
  "reason": null,
  "retry_after_seconds": null,
  "error": null,
  "status_url": "/v1/weather/tasks/f7be9a50-93e3-4dc7-95cc-e13204b31176"
}
```

调用方轮询`GET /v1/weather/tasks/{task_id}`。状态固定为
`QUEUED → RUNNING → COMPLETED`，执行故障则进入`FAILED`。业务结果只有三种：

```text
COMPLETED + YES  = Weather Agent建议严格超过阈值
COMPLETED + NO   = Weather Agent建议不超过阈值
COMPLETED + WAIT = 当前不发布方向，稍后可按retry_after_seconds重新提交
FAILED + error   = 工作流故障，没有天气建议
```

同一个`request_id`和相同任务体重复POST会返回`200 OK`及原`task_id`，不会再次调用模型；
同一`request_id`若改了机场或阈值则返回`409 REQUEST_ID_CONFLICT`。故障后若业务决定重试，
应生成新的`request_id`，保留原失败任务用于审计。

Next.js主流程不接收完整科学案卷。人工复盘或审计时单独调用
`GET /v1/weather/tasks/{task_id}/audit`读取内部`TaskDecisionReport`；任务尚未完成或失败时
该接口返回`409 AUDIT_NOT_AVAILABLE`。

生产审计台使用`GET /v1/weather/tasks`读取最近任务，可选`station`、`status`、`limit`
和`offset`查询参数；它只读取Weather Agent自己的持久化任务，不重新调用模型。
Next.js通过`/api/weather-agent/*`服务端代理访问这些接口，浏览器不直接连接8088。
`/weather-agent`页面允许人工提交单个严格阈值任务、观察任务状态并查看完成任务的
决策理由、支持/反方证据、失效条件和版本。人工页面不会下单；页面的shadow展示标签
也不决定自动策略的交易资格。三源保守下限Worker通过同一任务客户端异步调用本接口，
将正式发布的YES作为入场必要条件，再执行独立的交易检查；订单仍由Next.js负责。
审核轮次、重试、有效期与订单关联见[三源入场审核说明](../../next/services/model-agreement-trader/README.md)。

Next.js可以只封装提交和轮询，不需要知道Investigator、CaseFile或双侧研究员：

```ts
type WeatherDecision = "YES" | "NO" | "WAIT";

const submitted = await fetch(`${WEATHER_AGENT_URL}/v1/weather/tasks`, {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    ...(WEATHER_AGENT_KEY
      ? { Authorization: `Bearer ${WEATHER_AGENT_KEY}` }
      : {}),
  },
  body: JSON.stringify({ request_id, station: "ZBAA", threshold_c: 29 }),
});
if (!submitted.ok) throw new Error(`weather submit failed: ${submitted.status}`);
let task = await submitted.json();

while (task.status === "QUEUED" || task.status === "RUNNING") {
  await new Promise(resolve => setTimeout(resolve, 2_000));
  const polled = await fetch(`${WEATHER_AGENT_URL}${task.status_url}`, {
    headers: WEATHER_AGENT_KEY
      ? { Authorization: `Bearer ${WEATHER_AGENT_KEY}` }
      : {},
  });
  if (!polled.ok) throw new Error(`weather poll failed: ${polled.status}`);
  task = await polled.json();
}

if (task.status !== "COMPLETED" || task.decision !== "YES") {
  return { action: "DO_NOT_ORDER", weatherTask: task };
}
return {
  action: "CONTINUE_TO_ORDER_RULES",
  decision: task.decision as WeatherDecision,
  weatherTask: task,
};
```

这个外壳没有复制天气分析逻辑：后台直接调用与`analyze`相同的
`ScientificThresholdWorkflowService`，完整报告和内部审计仍写入Weather Agent自己的
SQLite。HTTP任务状态也持久化在同一数据库。目前执行器是单进程、有并发上限的
in-process worker；服务重启时未完成任务会明确标记`FAILED/SERVICE_RESTARTED`，不会
永久停在`RUNNING`。未来如需多实例或崩溃后自动续跑，可在不改变HTTP合同的前提下把
执行器替换为持久化队列。

`sdk-check` 会构造真实 SDK Agent 并打印其模型、结构化输出类型和工具，但不会
联网或消耗 API。`model-check`会进行一次真实、可能含有界重试的付费文本能力探测，验证连通性、
结构化输出和严格`>`语义；失败时返回退出码2且不打印供应商响应正文。它适合作为
部署前人工/CI凭据环境检查，但不会在服务启动时隐式调用付费模型。密钥由部署配置
提供，业务日志和探针输出都不得打印密钥。

`fetch` 直接访问 Aviation Weather Center 的结构化接口，同时请求 METAR 与 TAF。
METAR 被归入 `surface_observation`，TAF 只归入 `forecast_context`。两者都保留原始
报文；完整原始 JSON 归档到 `raw_weather_records`，方便审计和重新解析。上游返回但
发布时间晚于 `as_of` 的记录会归档，却不会进入该轮 `EvidencePackage`。
TAF还会被确定性地拆成有效时段、变化类型、概率、风、云和天气现象，并标记对流、
降水、限制升温的云层、强风和变化窗口；AMD/COR/CNL状态及可选的`TX`最高温组也会
单独保留。TAF只调整天气情景与不确定性，不代替本站最高温模型。

正式阈值链不采集其他机场METAR，也不生成通用`upstream_surface_network`。跨城市
温度受距离、地形、下垫面和风场影响，无法作为目标站阈值的稳定证据。区域云雨、
边界和对流传播改由目标站自身风温湿变化以及卫星/雷达空间序列判断。

Weather Agent不采集或使用数值天气预报（NWP）。NWP不进入Investigator、冻结CaseFile、
两侧研究或Manager裁决，也不作为天气发布或投资资格门槛。正式分析以当日METAR/TAF、
观测派生、卫星/雷达、区域实况和历史观测资料为证据边界。

采集完成后，`MetarHeatingFeatureEnricher` 会增加一条
`heating_chain_features` 证据，包括最近 90 分钟温度回归斜率、连续同温平台时长、
当日净升温、最高温、METAR 云量代理和降水标记。这些是确定性特征，不由模型估算。
近期斜率明确标记为描述性特征，禁止把它线性外推为当日最高温。

对覆盖范围内的站点，默认还会读取 JAXA Himawari Monitor P-Tree 的点位时间序列。
有效CLOT进入`radiation_cloud`，合格的定量SWR进入`surface_radiation`；`nan`和产品
填充值不会被解释成零辐射或无云。点位批量接口为空或最新有效点超过40分钟时，
SWR与CLOT都会改查最近120分钟的逐时次point-pick接口；回退后仍陈旧的产品不会发布，
因此不能满足正式信号的最低证据门槛。点位接口和区域接口共用相同的分类重试、
总重试预算与并发失败收敛机制。JAXA超时或返回异常时，管线会增加
`data_quality`记录并继续处理METAR。LEMD、UUWW、LLBG和FACT不在Himawari覆盖范围内，代码会跳过该来源，
不会把缺失的JAXA证据解释为无云或低辐射。

LEMD、UUWW、LLBG和FACT改用EUMETSAT EUMETView的公开WMS接口获取Meteosat-12/MTG FCI图像：最近一小时
的Geo Colour和IR10.5序列，以及最新Cloud Type和Dust快照。请求使用`CRS:84`明确
经纬度轴顺序，所有原图、目标机场标注图、联系图、源URL和SHA-256都会归档。
公共`satellite_scene`层计算机场焦点、八方向扇区和连续帧变化；启用`--vision`时，
视觉模型会查看这些审计资产并输出云场形态与演变。渲染颜色或亮度不能当作定量
云量、云温或`W/m²`辐射数据。

KDAL使用NOAA NESDIS ArcGIS ImageServer获取GOES-East图像。采集器先查询过去24小时
影像目录并锁定不可变的raster ID，再导出机场周边的GeoColor与ABI Band 13红外序列，
以及最新ABI Band 10水汽图。原图、KDAL/KDFW/KRBD/KAFW标注图、联系图、源URL、
raster ID和SHA-256都会归档；同样不得把渲染亮度解释成定量辐射或校准云温。

SBGR和SAEZ复用同一套GOES-East区域图像链，分别按本站坐标重新裁切和标注。巴西与
阿根廷站点不会调用美国NWS RIDGE雷达；在本地雷达源尚未独立接入前，Agent必须把
雷达状态列为未观测，而不能把TAF雷暴概率描述成已经发生的对流或冷池。

KDAL同时使用NWS RIDGE II的KFWS标准反射率图。`radar-fetch`抓取最近10个独立帧，
使用HTTP `Last-Modified`作为保守的发布时间代理，把循环覆盖的GIF立即转成不可变PNG，
并保存原始帧、KDAL标注图、联系图、源URL和SHA-256。视觉层只判断机场降水、对流
组织、可见演变、可能的出流边界和对机场威胁；反射率图本身不能证明冷池已经到站，
必须再由METAR温度、露点和风向变化确认。

KDAL仍要求采集`satellite_scene`和`radar_scene`。当TAF、本站METAR或周边站显示对流、
降水、厚云增长或边界风险时，两者必须达到`semantic_status=SUCCEEDED`；晴空稳定日不再
仅因视觉模型未配置而禁发。上游图像缺失本身仍是证据缺口。

Weather Agent不要求历史数据预同步。正式任务会按配置从AWC补抓近期同站METAR并写入
原始档案；当前只把无前视的候选路径交给Investigator选择，不会把多年历史基线、
候选日后续结果或自动生成的加热债务/追回能力当作已经完成的正式能力。

`analyze` 才会启动完整链路并调用OpenAI模型：实时METAR/TAF、卫星/雷达、
确定性特征、结构化Agent提案、Python校验、正式Signal与State事务落库。运行前需要
提供模型API密钥。`fetch`、`sdk-check` 和全部测试均不会调用模型；`model-check`、
`vision-check`和`analyze`会真实调用模型。生产验收不能只看一次最小探针成功，还要
完成至少一轮正式任务，并确认不确定结果会成为`WAIT`、故障会成为`FAILED`，而不是
错误的`NO`。

`market-fetch`使用Gamma事件发现和公开CLOB订单簿，不需要钱包或交易密钥。ZBAA、ZHHH、
ZUUU、ZUCK、ZSPD、ZSQD、RKSI、RKPK、UUWW、LLBG、FACT、SAEZ、LEMD、KDAL、SBGR分别映射为Beijing、Wuhan、Chengdu、Chongqing、Shanghai、Qingdao、Seoul、Busan、Moscow、Tel Aviv、Cape Town、Buenos Aires、Madrid、Dallas、Sao Paulo，
日期始终按站点本地日生成。
快照写入`polymarket_weather_snapshots`，每个档位的可执行报价写入
`polymarket_weather_quote_snapshots`。该市场组件不会直接注入第一阶段天气Agent：天气
概率必须先在看不到盘口的情况下冻结，之后才能由独立交易决策阶段比较公平概率和
可执行价格，避免盘口锚定。

市场快照同时归档事件`description`、`resolutionSource`及从NOAA URL解析出的结算站。
若来源URL明确给出四字符站点但与请求站不一致，采集立即失败，不能把城市市场静默
映射到错误机场。旧快照没有这些新增字段时仍可读取。

自动`opportunity`入口已随历史样本链删除。市场只读、冻结预测、投资校验和回放模块
仍是独立研究组件，但调用方必须显式提供一个有出处的冻结概率分布；Weather Agent
不会再从多年METAR历史自动制造该分布，也不会把盘口注入天气裁决。

冻结阶段还会生成`primary_corridor`：从按温度排序的互斥档位中，选择覆盖至少60%
概率的最短连续区间，并记录最高单档概率及其相对第二名的优势。只有最高单档概率
至少50%、且领先第二名至少15个百分点，才设置`exact_bucket_resolved=true`。如果主
走廊仍横跨相邻档位，说明系统只能判断温度范围，不能可靠分辨一两华氏度的盘口边界。
此时Investment Agent必须对走廊内任何单档YES或NO建议`WATCH`，Python也会追加
`ADJACENT_BUCKET_RESOLUTION_INSUFFICIENT`硬拒绝。`HOT/COLD`只描述当前升温路径方向，
不能被解释为自动跨入下一高温/低温档。旧冻结快照没有该字段时，交易校验会从原始
档位概率重新计算，不能绕过新门禁。

影子层的`calibrated=false`和`execution_eligible=false`是硬约束；Investment Agent和
Python交易规则仍只使用正式`bucket_probabilities`计算公平概率。只有经过冻结时刻回放，
证明影子分布的Brier/log loss、校准度和交易摩擦后收益优于基础分布，才允许另起策略
版本晋升。正式`ENTER`还要求样本外概率校准、至少50个样本日、扣费净边际至少8个
百分点和连续两轮同方向确认。任一门槛缺失
时，即使原始价差很大也保持`WATCH`。

`replay`要求显式提供已经核验的最终结算温度和来源，不会把日内METAR最高值或邻站
温度自动冒充市场结算。每个冻结预测只匹配其`frozen_at`之后、默认30分钟窗口内的
第一份盘口快照；早于冻结时刻的快照不会进入评分。最终温度按当时市场自身的摄氏/
华氏取整和档位边界映射为唯一赢家。结算写入`verified_weather_settlements`，同一
机场日不能被另一组温度或来源静默覆盖；回放报告追加到`weather_replay_reports`。

每次回放分别输出基础/影子分布的多分类Brier、log loss、最高概率档命中率，以及
影子冷暖方向翻转数。研究交易模拟只交易互斥档位的YES份额：入场用best ask，退出用
best bid，并计入归档费率；只有扣费净边际达到`--entry-edge`才换仓。缺费率时默认不
伪造收益，可通过`--assumed-fee-rate`显式做敏感性实验；回放候选同样服从主概率走廊
的单档解析门禁。`replay-summary`只选每个结算日
最新一份报告，汇总跨日均值、top-label可靠度分箱/ECE、换仓次数和一份额模拟收益。
这些是研究指标，不会自动把`calibration_ready`改成true。

`investigate` 保留为独立的按需工具调试入口。它以固定 `as_of` 创建调查会话，初始只采集
本站航空报文；Agent会看到当前缺失的必需证据组和可用工具目录，自行决定是否调用
`himawari_point_series`。工具返回的证据只能追加，不能改写既有事实；所有派生特征
都会基于最新账本重建。最终仍经过与 `analyze` 相同的Python证据ID和发布资格校验。
调查轨迹写入 `weather_investigations`，不会依赖SDK会话作为长期记忆。ZBAA正式阈值
链也已复用同一个`InvestigationSession`：`analyze --threshold-c ...`先冻结基础航空
证据，再由Python并行预取点位辐射和区域卫星/视觉证据；
`ScientificWeatherInvestigator`判断证据意义并在失败或新缺口时按需重试，最后冻结
CaseFile。Python同时为案卷证据标注`DIRECT_OBSERVATION`、
`DETERMINISTIC_DERIVATION`、`REMOTE_SENSING`、`REGIONAL_CORROBORATION`、
`FORECAST_GUIDANCE`等角色；角色不由模型自评。两侧研究员
始终没有数据工具，不能各自追加或重解释证据。

`shadow-tick`是供系统cron、systemd timer或现有Next.js调度器每1—5分钟调用的幂等入口。
它只运行落在宽限窗口内的当地时点，不补写已经错过的历史时点；默认时点为当地
08:00、09:00、10:00、11:00和12:00。命令本身不安装操作系统定时器。每个
“机场×当地日期×当地时点×阈值”在SQLite中只会成功一次，并保存实际信号的`as_of`。

动态工具目录还包含 `himawari_region_sequence`。该工具直接请求JAXA P-Tree区域
图像接口，以机场为中心拼接 `3×3` TMS 瓦片，并在审阅图上标记主机场与城市
配置中的邻近机场。VIS/TIR 保存完整 10 分钟序列及联系图；CLOT/CLTP/SWR
从最近 30 分钟选择最新有效空间快照，以控制请求量并避开产品发布时差。原始拼图、
标注图、SHA-256 和每个源 URL 都会归档，便于复核。

P-Tree网页瓦片是未公开承诺稳定性的渲染CGI接口，按best-effort供应商处理：客户端
最多4路并发；对连接/读写错误及 `408/425/429/5xx` 最多尝试3次，使用指数全抖动并
限制一次序列任务的总重试预算；`Retry-After` 秒数会优先采用。任何并发分支失败时，
其余任务都会取消并收敛，避免事件循环关闭时遗留请求。JAXA缺测还可能表现为
`HTTP 200 image/png`，所以透明图、纯黑图和居中 `NO DATA` 图均按缺测处理，不能进入
视觉证据。区域中心瓦片必须有效，拼图覆盖率至少75%。每个产品会记录
`CURRENT/FALLBACK/STALE`、回退分钟数、数据年龄、重试数和瓦片覆盖率；缺产品或陈旧
产品使 `data_quality_status=DEGRADED`，有效的较早时次则标为
`USABLE_WITH_FALLBACK`。

JAXA 前端的 URL 使用 OpenLayers `{-y}` TMS 坐标，而机场定位使用标准 XYZ/
Web-Mercator 坐标。实现会显式转换 y 轴；不能把两者直接混用。每帧还会记录机场
像元、亮度变化和连续帧平移代理。这里的SWR是渲染图像，只作为空间形态证据，
不能替代点位 `W/m²` 数值，也不会满足ZBAA的数值SWR发布门槛。

卫星图分析本身位于公共 `satellite_scene` 层，不依赖JAXA或具体城市。该层固定输出
机场焦点、八方向扇区、连续帧变化和质量限制，并可插入视觉模型后端。视觉后端只
描述云场空间事实，不负责给出偏冷/偏热结论；城市Agent再结合本地规则、风和辐射
证据进行判断。`semantic_status=SUCCEEDED` 才代表模型实际看过图片，
`NOT_CONFIGURED/FAILED` 时只能使用确定性图像指标。视觉失败不会丢掉已有卫星证据。

视觉连接独立配置在 `[vision]`。默认可用 `inherit_llm_connection=true` 复用主Agent
的API连接，也可以设为 `false` 后单独填写 `provider/api_mode/base_url/api_key/model`，
因此更换视觉API不会影响文本分析模型。先运行最小能力探测：

```bash
weather-agent --config config/weather-agent.local.toml vision-check
```

LEMD可单独抓取并执行视觉识云：

```bash
weather-agent --config config/weather-agent.local.toml satellite-fetch \
  --station LEMD --lookback-minutes 60 --vision
weather-agent --config config/weather-agent.local.toml analyze \
  --station LEMD --no-himawari --vision
weather-agent --config config/weather-agent.local.toml satellite-fetch \
  --station KDAL --lookback-minutes 60 --vision
weather-agent --config config/weather-agent.local.toml radar-fetch \
  --station KDAL --lookback-minutes 30 --frames 10 --vision
weather-agent --config config/weather-agent.local.toml satellite-fetch \
  --station SBGR --lookback-minutes 60 --vision
weather-agent --config config/weather-agent.local.toml analyze \
  --station SBGR --threshold-c 29 --no-himawari --vision
```

该命令只发送一张128×128合成PNG，并返回 `semantic_status`、失败类别和结构化结果。
真实抓取可用 `satellite-fetch ... --vision` 临时开启，或在配置中设置
`vision.enabled=true`。失败分为超时、鉴权、限流、不支持图片、不支持结构化输出、
上游API错误和无效模型输出；任何失败都不会删除确定性场景事实。

`status` 是站点预测输入检查入口：它联网更新数据并打印当前METAR升温特征、
剩余太阳窗口、云雨、辐射和区域实况，但不调用LLM。输出会分别列出
`evidence_collection_ready`、`visual_semantic_review_ready` 和
`formal_signal_inputs_ready`；若关键实时来源或必须的视觉识云缺失，会明确
列出 `missing_required_evidence_groups`，不会给出伪完整信号。

ZBAA 从 `zbaa-v4` 起把区域 Himawari 序列和视觉语义识云写成正式信号硬门槛；
`zbaa-v5`进一步启用科学案卷与严格GT阈值裁决；`zbaa-v7`删除历史基线及其派生链；
`zbaa-v8`继续采集CLOT，但不再把云像元才有意义、可能返回空值的CLOT设为无条件硬门；
`zbaa-v9`移除其他机场METAR证据并启用公共阈值单调性发布保护。
ZBAA 的 `analyze --threshold-c ...` 在相应来源启用时会自动抓取机场周边区域的
VIS/TIR/CLOT/SWR 场景，
不再要求先手工运行 `satellite-fetch`。只有 `satellite_scene` 的
`semantic_status=SUCCEEDED`，且分析结论实际引用该证据，信号才可标记为正式；标量
SWR仍是硬门槛，CLOT存在时作为重要云光学证据，缺失时由视觉、辐射和实况共同约束，
不得把空值本身解释为晴空。正式运行北京分析应启用视觉：

```bash
weather-agent --config config/weather-agent.local.toml analyze \
  --station ZBAA --threshold-c 29 --vision \
  --request-id nextjs-zbaa-20260901-gt29
```

CLI与HTTP顶层统一返回`status`、`decision`、`confidence`和`reason`。CLI同时打印
`audit`供本地调试，HTTP主任务资源则通过独立`/audit`端点提供完整科学记录。语义固定为：

```text
COMPLETED + YES  = 天气Agent建议当日最高有效METAR严格超过阈值
COMPLETED + NO   = 天气Agent建议不超过阈值
COMPLETED + WAIT = 证据/引用/置信度不足；不下单，可延迟重算
进程失败         = 没有天气结果
```

`TaskDecisionReport`同时区分`decision_reason`（为什么判断YES/NO）与
`publication_reason`（为什么Python允许发布或扣留），并附关键支持/反证、观察条件、
失效条件和各层版本。相同报告原子写入`weather_task_reports`。`YES/NO`只回答天气事件，
不是订单指令；调用方若使用它驱动后续流程，至少必须同时检查
`decision=YES`，市场和风险规则仍由调用方负责。

自动天气到投资的入口已删除，不会把二元阈值建议直接变成可交易概率。
`investigate` 虽用于工具调试，仍会写入信号与机场日状态，调试应使用
独立数据库；正式科学阈值任务请使用 `analyze`。

### 连续观测与反复反转控制

ZBAA、ZHHH、ZUUU、ZUCK、ZSPD、ZSQD、RKSI、RKPK、UUWW、LLBG、FACT、SAEZ、LEMD、SBGR、KDAL每次带阈值的`analyze`会额外返回`decision_trace`，其中保存中立
`InvestigationCaseFile`、严格超过案、不超过案、各自引用的证据与最终裁决，并以
`scientific-threshold-debate-v10`版本写入`weather_decision_traces`；新正式案卷均为
`scientific-case-file-v10`，保留物理初诊、补查及可选相似日结果／走廊；旧V5至V9仍可读取。两侧研究员只能
引用CaseFile已经确认的事实，不能重新解释原始图像。这份记录是后续结算评价和Agent
反思的输入，不会在当轮自行修改站点策略。

`analyze`和`investigate`不是相互独立的一次性问答。系统按机场本地日期保存上一轮
已验证路径、论点、失效条件、证据组指纹和待确认方向。每轮会先生成
`observation_context`，明确哪些证据组真正发生了变化，再交给Weather Agent判断。
这里复用的是机场日物理路径，不是上一阈值的最终裁决；每个正式科学阈值任务都有
独立`task_id`，即使机场和`as_of`相同也不会覆盖另一阈值的裁决轨迹。

大模型可以提出与上一轮不同的`proposed_path_tendency`，但不能直接覆盖正式路径。
默认必须连续两轮出现 materially changed 的观测证据，路径才从
`PATH_CHANGE_PENDING`晋升为`PATH_CHANGE_CONFIRMED`。第一轮待确认期间保留上一条
已验证路径并设置`signal_eligible=false`，因此不会触发投资handoff。只有加热阶段、
机制描述或置信度变化而方向不变时，记录为`STATE_UPDATE`，不会被误认为反手信号。
重复抓取完全相同的证据不会增加确认次数。

模型若引用不存在的证据ID，代码不会猜测或模糊映射；它会在同一冻结证据上重试
一次，第二次仍失败才拒绝该轮。这让大模型负责机制理解，同时由确定性层控制证据
真实性、状态连续性和交易资格。

### Station Learning Memory

录入核验结算并执行`replay`后，系统会自动重建该站的影子学习记忆。每一轮历史
信号会按站点当地时间与最终最高温对齐，并归入“季节 × 当地时段 × 主机制”组合，
统计路径命中率、中心温度绝对误差、区间覆盖率、待确认/已确认反转次数，以及被
正式引用的证据组在这些信号中的表现。

```bash
weather-agent --config config/weather-agent.local.toml learning-rebuild --station ZBAA
weather-agent --config config/weather-agent.local.toml learning-summary --station ZBAA
```

证据组统计只是观测相关性，不宣称某工具具有因果贡献。记忆默认
`SHADOW_ONLY`；同一机制组合至少积累20个结算日和50轮信号后，只能变成
`REVIEW_CANDIDATE`，`deployment_allowed`仍固定为`false`。它不会自动改写站点规则、
概率或生产Prompt。后续必须通过时间点回放、证据消融和样本外比较，才能决定是否
人工晋升。

从启用连续学习开始，每个正式分析会把完整`EvidencePackage`与信号、状态放在同一
SQLite事务中归档。学习重建会比较相邻时间点的中心预测、最终绝对误差和路径变化，
形成`InformationIncrement`。如果误差从1.5°C降到0.5°C，记录为+1.0°C改善；同一轮
多个证据组同时变化时标记`attribution_confounded=true`，不会把改善全部归因于卫星
或某一个工具。

可以查看某个结算日所有可复现的留一证据组消融case：

```bash
weather-agent --config config/weather-agent.local.toml ablation-manifest \
  --station ZBAA --local-date 2026-08-29
```

manifest只定义冻结输入和被移除的`source_group`，并指出该移除是否破坏站点正式信号
硬门槛。它不生成虚假的反事实结果：真正的消融必须固定Agent版本、Prompt、概率映射
和随机性，对每个case重新运行；在完成这些配对运行前，`causal_claim_allowed=false`。

## 下一条实施链

目前METAR/TAF、卫星、雷达、同站近期相似日候选、冻结时刻回放和跨日可靠度汇总
均已进入独立weather-agent链路。已完成的后续项：

1. 在LLM冻结相似日选择后揭示这些日期的后续轨迹，并生成可审计的剩余升温分布（已完成）；
2. 接入同一历史截点可获得的TAF版本，比较今日与相似日预报情景（已完成）；
3. 形成经验最高METAR温度走廊，再与严格阈值比较（已完成，见`scientific-case-file-v9`）。

尚未完成的后续项：

1. 持续采集同一机场日的多轮冻结预测并在日终录入核验结算；
2. 累积足够结算日后完成样本外比较，人工评审通过才升级生产策略。
