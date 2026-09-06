# 机场接入与公共分析契约

契约版本：`weather-analysis-contract-v9`。初始代码基线：`e2936bc`；
当前现状已包含SBGR v4、ZHHH v5、LEMD v6、KDAL v4迁入及ZUUU v4、ZUCK v4、
ZSPD v2、ZSQD v2、RKSI v2、RKPK v1、UUWW v1、LLBG v1、FACT v1、SAEZ v1接入，见
[SBGR迁入记录](sbgr-migration.md)、[ZHHH迁入记录](zhhh-migration.md)与
[LEMD迁入记录](lemd-migration.md)、[ZUUU接入记录](zuuu-onboarding.md)、
[ZUCK接入记录](zuck-onboarding.md)、[ZSPD接入记录](zspd-onboarding.md)、
[ZSQD接入记录](zsqd-onboarding.md)、[RKSI接入记录](rksi-onboarding.md)、
[RKPK接入记录](rkpk-onboarding.md)、[UUWW接入记录](uuww-onboarding.md)、
[LLBG接入记录](llbg-onboarding.md)、[FACT接入记录](fact-onboarding.md)、
[SAEZ接入记录](saez-onboarding.md)、
[KDAL迁入记录](kdal-migration.md)。

本文规定新增机场和迁移既有机场时必须遵守的公共流程、扩展边界和验收方法。
它是仓库开发契约，不是已经实现的 API 或自动化检查器。现有实现与目标的差异见
“当前实现与迁移边界”；不能因本文已写入仓库就宣称代码迁移完成。

全新机场在进入本接入流程前，先按
[机场可预测性准入规范](airport-predictability-admission.md)完成研究审查。短期侦察、
数据源可用或代码能够运行，均不能单独证明该机场适合生产阈值判断。

V2将正式任务的数据采集和有界重试完全交给Python，Scientific Investigator通过
初始输入一次性读取冻结证据且不注册任何Tool；这是针对生产Tool循环的公共执行协议修复。CaseFile与阈值事件语义未变，
旧审计记录仍可读取。

V3移除通用邻近机场METAR和`upstream_surface_network`。其他机场温度不再作为目标
机场阈值事件的正式证据；空间演变由目标站观测、卫星和雷达承担。每轮保存与阈值无关
的物理证据指纹，Python对同一指纹下的不同阈值执行单调性发布校验。

V4加入同一机场近期METAR相似日的无前视召回。Python按机场当地时刻截断历史路径并
先筛最多五个候选，Scientific Investigator可选择最多两个或明确没有可靠相似日。
候选阶段禁止向模型暴露截点后的温度和最终日最高。V5加入选择后结果揭示，V6加入
今日/历史同截点差异，V7加入历史TAF对比，V8加入经验最高温走廊；历史云/辐射对比
仍未完成，不能把“相似”直接当作阈值结果。

V9升级公共调查过程：先进行不含任务阈值、TAF数值和上一轮结论的物理初诊，模型
提出最多三个有明确支持／反证特征的问题，Python执行一次有界补查，再完成最终
Scientific Investigator、冻结CaseFile和双侧裁决。任务输入及YES/NO/WAIT输出不变。
新增可选ECMWF背景场、具体事实审计与离线阈值评分；实施边界、配置、验证和剩余
缺口见[V10气象调查改造](research-v10.md)。V2的禁止模型直接调用工具和操作重试
仍然有效，但“不能提出任何补查问题”的限制由本版取代。

## 1. 业务入口：分析任务

Weather Agent 接受一个天气问题，例如“KDAL 当地今天最高温是否严格 >35℃”，
然后组织调查并回答。METAR/TAF 是证据来源；手动调用、API、定时器是调用方式；
市场分析是独立的下游用途。它们都不能代替天气任务本身。

规范层面的任务定义必须包含以下信息；这是逻辑契约，不代表当前已有同名数据模型：

| 信息 | 约束 |
| --- | --- |
| 机场 | 明确的受支持 ICAO 站点；城市名称必须先映射到已核验站点，有歧义时先澄清 |
| 当地日期 | 按机场 IANA 时区解释“今天”，不使用调用者或服务器所在日期 |
| 事件 | 当地该日、该站有效观测的最高温是否严格超过阈值 |
| 单位与口径 | 阈值单位、观测来源及温度精度必须明确；不得混同天气事件和市场结算规则 |
| 本轮 `as_of` | 带时区的冻结时刻；本轮所有采集和派生计算使用同一时刻 |
| 版本 | 记录站点策略、公共决策和案卷版本，保证后续可追溯 |

当前公共阈值口径为严格 `>` 的整数摄氏度 METAR 任务：`>35℃` 要求至少报告
`36℃`，`35℃` 本身不算跨越。其他单位或观测精度不能静默套用这一规则。
若新增任务类型，需要显式转换和对应测试，不能在 Prompt 中临时修改判定口径。

“已经跨越”看当日有效观测最高温；“从当前还需升温多少”看最新实测温度。
两者必须分开。例如当日最高29℃、当前26℃、目标报告30℃，尚未跨越且需从当前
再升4℃，不能把当日最高到目标的1℃当作当前追回需求。已跨越的事件不因随后降温
而恢复为未跨越。缺测或观测窗口不完整时必须保留限制，不声称掌握完整日最高温。

同一任务可多次调用，每次创建独立调查并冻结新的 `as_of`。跨轮比较须匹配机场、
当地日期、单位和事件口径。不同阈值仍保存独立任务，但相同物理证据指纹下必须满足
严格阈值单调性；不能出现较高阈值更看多、较低阈值反而更看空。策略版本变化也必须
在比较时标明。

## 2. 所有机场复用的公共流程

```text
结构化天气任务
    ↓
Python 解析任务、加载 Station Profile
    ↓
Python 根据机场策略与运行配置确定工具、必需证据及预算
    ↓
采集基础观测 / 并行预取已配置来源，生成确定性特征
    ↓
物理初诊（不含阈值/TAF）→ Python一次有界补查 → Scientific Investigator检验H0及冷热/质量竞争解释
    ↓
冻结相似日选择；Python只揭示入选日结果、生成今日/历史同截点差异并派生经验最高温走廊
    ↓
冻结最终 EvidencePackage 与中立 InvestigationCaseFile
    ↓
EXCEEDS_THRESHOLD 研究员 ↔ DOES_NOT_EXCEED_THRESHOLD 研究员
    ↓
Threshold Manager：统一裁决天气事件
    ↓
Python：引用、时间、任务一致性、质量与发布资格校验
    ↓
Weather 建议 + 调查/决策轨迹 + 本轮状态
```

| 角色 | 必须负责 | 不得负责 |
| --- | --- | --- |
| Python 任务与工具路由 | 校验站点和日期、选择已注册来源、设置预算及超时 | 让模型猜坐标、时区、结算站、卫星覆盖或雷达站 |
| 采集器与派生器 | 归档原始证据、时间校验、确定性升温/太阳/历史特征 | 用缺测冒充零值，或让模型代做数值计算 |
| Scientific Investigator | 物理初诊提出有支持／反证特征的调查问题，Python补查后检验正常波动H0、限温、增温、观测/质量等竞争假设；检查区域、能量、云、背景和剩余升温 | 直接调用采集Tool、指定URL／机场／时间、操作重试、要求第二批补查，提前替任一侧站队，输出交易决定或修改策略 |
| CaseFile | 绑定任务、冻结时刻、Python证据角色、当前现象、竞争假设、因果结论状态、已入选相似日结果与未知项 | 把气候常识或历史结果当今日事实，把相关证据冒充独立验证，或在因果未决时强迫生成因果链 |
| 两侧研究员 | 只读同一案卷，列支持证据、必要未来条件、最强反证和失效条件 | 自行取数、重看原始图像、增加案卷未引用的证据、投最终票 |
| Threshold Manager | 比较两侧证据与因果链，输出超过、不超过或无建议及理由 | 按论点数量投票，读取盘口，编造精确最高温或概率 |
| Python 校验与存储 | 校验证据引用和资格、处理状态、保存可审计结果 | 为得到结论而放宽门槛，或把模型输出直接当作正式信号 |

工具目录、采集方案和有界重试由 Python 决定；正式模型不注册采集Tool。物理初诊
可在固定查询目录中提出最多三个不同问题，Python只执行一批：已有资料直接读取，
未尝试来源在共享预算内调用，失败预取不因模型请求重复重试。所有资料必须在本轮
as_of前可获得，随后发布的新资料属于下一轮。并行预取不是每个机场必须采同样数据；
不能跳过公共角色及冻结、校验边界。独立`investigate`调试入口保留原有权限。

当前公共案卷版本为`scientific-case-file-v10`，新增物理初诊及补查审计；历史V5至V9
仍可读取。它必须包含四类假设：
`NORMAL_VARIABILITY`（H0）、`HEATING_LIMITING`、`HEATING_ENHANCING`和
`OBSERVATION_OR_DATA_QUALITY`。若证据不能区分这些解释，允许因果状态为
`UNRESOLVED`并留下空因果链。Python按来源组固定证据角色。正式链先只向Investigator
提供经过同站、同当地时刻截断的近期相似日候选；选择冻结后，Python才从原始归档中
揭示最多2个入选日的后续METAR轨迹、最终报告最高温与剩余升温，并写入最终案卷。
V7由Python计算今日与入选日在同一截点的温度路径误差、最新温度、已升幅、斜率、
停滞、露点差和风场差异。V8在选择冻结后按相同当地截点查询AWC历史TAF，只采用当时
已经可获得的版本，对比剩余当地日的对流、降水、低云、强风、变化窗口和可选TX预报；
缺失、获取失败及AMD/COR差异必须保留。V9由Python把入选日剩余升温投影到今天最新
温度（并以下限取今日已实现最高温），确定性生成经验最高温走廊：冷封顶、主要区间与
偏热突破界；它是与严格阈值无关的条件历史区间，供Manager定位阈值落在哪个历史边界
附近，不能单独支撑跨越结论。
两侧与Manager必须输出相似日适用性及理由。这些历史结果不是今日直接观测、不是校准
概率，TAF也只是预报背景，二者均不能单独支撑正式方向。当前阈值裁决版本为
`scientific-threshold-debate-v10`；Manager必须输出决定性实时证据、剩余升温论证、
相对TAF信息增量和最强反证回应。历史云/辐射对比仍未完成。

裁决按证据占优下判断，而非要求证明一方：反方情景未被 100% 排除、因果归因
`UNRESOLVED`、可选产品缺失或置信度非 HIGH，均不单独构成 `NO_RECOMMENDATION`
的理由；这些属于失效/观察条件，只有当方向本身无法分辨时才弃权。

正式模型输出使用四个固定假设槽位；假设ID和类别由Python生成，不让模型自行维护
列表完整性。Python会把无因果链的`PARTIAL/ESTABLISHED`保守降为`UNRESOLVED`，并把
证据不足却声称`ESTABLISHED`的结果降为`PARTIAL`。这只收紧因果强度，不替模型生成
YES/NO方向。仍然非法的证据引用会有限重试并以`INVESTIGATION_OUTPUT_INVALID`失败，
具体校验问题写入失败审计，不得只留下无上下文的`ValueError`。

## 3. 机场差异只通过三个扩展面表达

下列三层是职责划分；当前多数配置仍保存在同一个 `StationProfile` JSON 中，
并没有独立的 `EvidencePolicy` 或 `ClimatePolicy` 类。不要把概念名称当成现存 API。

| 扩展面 | 当前字段或位置 | 接入要求 |
| --- | --- | --- |
| Station Profile：机场身份 | `station`、坐标、海拔、`timezone`、市场城市映射 | 核验目标观测/结算站及来源；不以其他机场温度推断本站阈值 |
| Evidence Policy：证据策略 | `satellite_provider`、`himawari_supported`、雷达字段、`minimum_evidence_groups/products`、语义门槛；供应商路由与运行开关 | 根据覆盖选择来源，明确必需/条件必需/辅助证据，定义缺测、陈旧和失败处理 |
| Climate Policy：气候机制 | `climate_notes`、`priority_mechanisms`、峰值时段、露点差和风向阈值 | 说明城市/季节优先检查的机制与证据，不把气候先验当作今天已发生的事实 |

新机场须显式核验时区、覆盖和关键默认值，不能依赖默认 `himawari_supported=true`
等字段而误用供应商。复制既有 JSON 只能作为字段参考，不能继承未经核验的机场事实。
新增事实和阈值依据应记录官方来源或历史统计方法、核验日期及限制。

运行配置会影响实际启用的来源，例如卫星、雷达和视觉开关。机场配置
表示需要什么，部署配置表示本轮能调用什么；关闭必需来源必须显式留下缺口，
不能把“未启用”解释为“不再必需”。不能向用户保证所有配置来源每轮一定可用。

新供应商应实现公共 provider 接口，并注册来源组及工具能力。供应商覆盖与数据格式
可以有分支，但不能为城市复制整条分析链，或另写城市专属的 Investigator/Manager。

## 4. 不随机场改变的证据与安全规则

- 原始证据只追加；新增证据后重算派生快照，冻结后两侧不得各自增删材料。
- 证据必须满足冻结时刻的可用性规则；日后获取的数据、模型运行或结算不能混进
  历史时点输入。原始记录、来源时间和资产校验信息须可追溯。
- 工具的网络请求成功、证据采集成功、证据质量合格是不同状态。空结果、仅返回
  `data_quality`、产品缺失或过期不能无条件记为成功。正式链的合理补采由Python在
  冻结前有界执行，不交给Investigator循环尝试。
- 供应商重试与调查工具预算都要有界；并发调用不能超预算。失败、取消、超时与
  跳过须有明确记录，不静默回退为另一套单模型决策。
- 必需证据质量与引用不合格时，不能发布正式阈值信号；保留观察结果、不确定性
  和缺口。哪些降级可用、哪些禁发要写入策略与确定性校验，不只交给 Prompt。
- 其他机场温度不进入正式阈值证据；TAF是预报背景；CAVOK/NSC/空云层不是总云量为零；
  渲染图亮度不是定量 SWR。视觉 `SUCCEEDED` 也不自动证明图像新鲜或产品完整。
- 同站相似日必须按本轮当地时刻执行无前视截断；先由Python召回，再由模型做语义
  选择。选择完成前不得暴露后续轨迹、最终最高温或是否跨阈值；没有可靠候选时必须
  允许明确缺席，不能强行类比。
- `HOT/COLD` 是相对路径诊断；`threshold_verdict` 是二元天气事件判断。
  `signal_eligible` 与 `threshold_signal_eligible` 不得混用，投资资格另行计算。
- 外部主任务合同只暴露`decision=YES/NO/WAIT`：YES表示严格超过，NO表示不超过，WAIT
  表示证据不足、低置信度或无方向建议。内部`TaskDecisionReport`继续保存完整发布检查，
  只能通过独立审计入口读取；不得为了简化调用方把WAIT映射为NO。
- 正式调用需关联任务、证据、案卷、双方情景、最终裁决和版本。失败调查也应可审计；
  调试入口不得无意覆盖正式状态，重试不得造成重复发布或跨任务状态串用。
- HTTP外壳只负责提交、状态、鉴权和结果交付，不得复制或绕过公共科学阈值链。
  API只接受已完成`scientific_threshold_debate`接入验收的机场；`request_id`是调用方
  幂等键，同键不得改机场或阈值。HTTP成功、工作流成功、天气建议正式发布是三层
  状态，必须分别表达，`WAIT`和`FAILED`都不得折叠为`NO`。
- 日终核验与学习只能生成可评估材料，不自动修改策略或启用交易。天气阶段不读取
  盘口；市场结算来源如与 METAR 天气任务不同，必须单独确认口径再评价。

## 5. 当前实现与迁移边界

下表描述当前各机场实现，不是新增机场可以自由选择的架构菜单。

| 机场 | 当前 `decision_architecture` | 主要区域来源路由 | 正式 `analyze` 是否走完整科学阈值链 |
| --- | --- | --- | --- |
| ZBAA | `scientific_threshold_debate`，zbaa-v9 | Himawari 点位与区域卫星 | 是，必须传 `--threshold-c` |
| KDAL | `scientific_threshold_debate`，kdal-v4 | GOES-East、KFWS 雷达 | 是；离线链通过，完整真实模型链待验收 |
| LEMD | `scientific_threshold_debate`，lemd-v6 | Meteosat/MTG | 是；离线链与真实白天完整模型链通过 |
| ZHHH | `scientific_threshold_debate`，zhhh-v5 | Himawari点位与区域卫星 | 是；代码和天气来源通过，当前模型端点未通过生产验收 |
| ZUUU | `scientific_threshold_debate`，zuuu-v4 | Himawari点位与区域卫星 | 是；离线链通过，完整真实模型链待验收 |
| ZUCK | `scientific_threshold_debate`，zuck-v4 | Himawari点位与区域卫星 | 是；离线链通过，完整真实模型链待验收 |
| ZSPD | `scientific_threshold_debate`，zspd-v2 | Himawari点位与区域卫星 | 是；离线链及真实天气来源通过，付费视觉与完整模型链待验收 |
| ZSQD | `scientific_threshold_debate`，zsqd-v2 | Himawari点位与区域卫星 | 是；离线链及真实天气来源通过，付费视觉与完整模型链待验收 |
| RKSI | `scientific_threshold_debate`，rksi-v2 | Himawari点位与区域卫星 | 是；离线链及真实天气来源通过，付费视觉与完整模型链待验收 |
| RKPK | `scientific_threshold_debate`，rkpk-v1 | Himawari点位与区域卫星 | 是；`SHADOW_ONLY`，离线链及真实来源探测通过，付费模型与无前视效果待验收 |
| UUWW | `scientific_threshold_debate`，uuww-v1 | Meteosat/MTG | 是；`SHADOW_ONLY`，离线链及真实来源探测通过，冬季关键证据、付费模型与无前视效果待验收 |
| LLBG | `scientific_threshold_debate`，llbg-v1 | Meteosat/MTG | 是；`SHADOW_ONLY`，离线链及真实来源探测通过，付费模型与无前视效果待验收 |
| FACT | `scientific_threshold_debate`，fact-v1 | Meteosat/MTG | 是；`SHADOW_ONLY`，离线链及真实航空、卫星与市场来源探测通过，付费模型与无前视效果待验收 |
| SAEZ | `scientific_threshold_debate`，saez-v1 | GOES-East；RMA2雷达尚无适配器 | 是；`SHADOW_ONLY`，模型能力探针通过；完整任务分别因GOES缺口正确`WAIT`、因模型无效JSON失败，稳定性、时延与无前视效果待验收 |
| SBGR | `scientific_threshold_debate`，sbgr-v4 | GOES-East；没有已配置雷达站 | 是，必须传 `--threshold-c`；离线验收通过 |
| 未配置机场 | 不支持 | 不猜测来源 | 拒绝 `unsupported station` |

成都、重庆、上海、青岛、首尔、釜山、莫斯科、特拉维夫、开普敦、布宜诺斯艾利斯、达拉斯接入序列已经完成；釜山、莫斯科、特拉维夫、开普敦与布宜诺斯艾利斯当前仅限影子运行。后续新增仍须逐站执行第6、7节，
不能因同属某种气候类型而复制现有策略。

当前需明确保留的差异：

1. CLI 接受 `--station` 等结构化参数，尚无通用自然语言城市任务解析器。
   `analyze` 使用实际调用时刻及机场当地今天；不能把本文中的日期契约理解为已支持
   任意历史/未来日期参数，也不能悄悄把用户指定的日期改成今天。
2. ZBAA、ZHHH、ZUUU、ZUCK、ZSPD、ZSQD、RKSI、RKPK、UUWW、LLBG、FACT、SAEZ、LEMD、SBGR、KDAL已使用通用科学工作流。新接入及迁移站应显式使用
   `scientific_threshold_debate` 并完成下述验收；仅改一个配置字段不算完成。
3. 路由仍有部分 Python 特例，例如 KDAL 的 NWS 雷达分支；这些是应逐步收敛的实现现状，
   不能据此声称所有来源选择已完全配置化。
4. 旧 `investigate` 仍会写入信号和机场日状态，不是无副作用调试接口。
   自动`opportunity`入口已删除；市场、概率与执行资格仍是独立下游。
5. `WeatherState`主要记录可跨阈值复用的机场日冷暖路径。ZBAA、ZHHH、ZUUU、ZUCK、ZSPD、ZSQD、RKSI、RKPK、UUWW、LLBG、FACT、SAEZ、LEMD、SBGR、KDAL正式科学链已为
   每轮建立`ThresholdTaskIdentity`，同一`as_of`的不同阈值分别保存任务、信号、调查
   和裁决轨迹；尚未完成的是跨轮阈值裁决状态机及命中、弃权、翻转专用评价。
6. 本次迁入已共享修复剩余升温计算，以及空结果、仅错误记录、缺声明来源组被记为
   成功而阻止补采的问题。Python补采完成按累计账本判断，允许不同轮次返回互补来源组；
   相同证据重试去重，不覆盖已有事实。正式科学链成功产物已原子落库，失败任务保存
   任务身份、失败阶段、错误类型和已有证据目录且不发布信号。区域卫星质量已进入
   公共确定性资格门槛：仅`CURRENT`或`USABLE_WITH_FALLBACK`可满足上述Himawari站点策略，
   `DEGRADED`固定扣留。CLOT缺值只有在点位SWR合格、VIS/TIR新鲜且视觉高置信确认
   机场焦点晴空时才允许明确替代，不能把“缺值”直接解释成晴空。

契约本身不是运行时检查器；上表的迁入由代码和测试实现。后续每次迁移须更新
本节现状、对应测试和版本，不能将“主分析链已接入”写成“所有验收能力已实现”。

## 6. 新增或迁移机场的操作步骤

1. **确认准入状态并核验任务。** 全新机场先完成可预测性研究，至少明确其当前为
   `RESEARCH_CANDIDATE`及适用范围；再确认 ICAO、当地日期/时区、观测来源、阈值单位与精度；
   记录坐标、历史站号、卫星覆盖和雷达的核验依据。城市名有歧义时先解决映射。
2. **填写三个配置面。** 在 `stations/<ICAO>.json` 写入身份、证据和气候策略；
   显式选择公共科学阈值架构并设置站点策略版本。根据当地机制制定证据门槛，
   不机械复制北京的 JAXA 产品要求，也不以“该源不好接”为理由删除必要证据。
3. **接入公共能力。** 当前新 ICAO 还需加入 `SUPPORTED_STATIONS`；核对 CLI 选择、
   模型校验和打包资源。复用已有 provider/enricher；缺少能力时扩展共享适配器、
   配置 schema 和注册表，并覆盖来源组、时间、质量和错误协议。
4. **走通完整任务。** 从正式入口确认实际构造的是公共科学工作流，运行时开关、
   视觉能力和预算能满足本站策略。首次完整调查与再次调用都要验证，不能只测抓取。
5. **离线验收与迁移。** 使用固定时刻、模拟供应商/模型和临时数据库执行下表。
   既有机场迁移还需检查旧入口、旧状态与归档兼容性；不得静默给旧裁决换任务口径。
6. **记录结果。** 更新 README、本文迁移表及接入记录。区分代码已接入、离线验证、
   真实来源验证和预测效果验证；任何尚未完成项都要明确标注，不能统称“已完成”。

可供下一位维护者定位的代码入口：

| 修改或检查内容 | 位置 |
| --- | --- |
| 站点配置与 schema | [stations](../src/weather_agent/stations)、[profiles.py](../src/weather_agent/profiles.py) |
| 站点白名单、任务、案卷、信号与状态 | [models.py](../src/weather_agent/models.py) |
| 来源选择、工具注册、正式Python预取/重试与动态调试入口 | [cli.py](../src/weather_agent/cli.py)：`_live_provider`、`_dynamic_investigation_registry`、`_analyze`、`_investigate`；[service.py](../src/weather_agent/service.py) |
| 公共科学编排 | [service.py](../src/weather_agent/service.py)：`ScientificThresholdWorkflowService` |
| 证据账本、工具预算、公共采集与派生 | [investigation.py](../src/weather_agent/investigation.py)、[evidence_pipeline.py](../src/weather_agent/evidence_pipeline.py)、[ports.py](../src/weather_agent/ports.py) |
| 同站近期METAR相似日召回与选择后结果揭示 | [metar_analogs.py](../src/weather_agent/metar_analogs.py)、[aviation_weather.py](../src/weather_agent/aviation_weather.py) |
| 科学调查与阈值辩论 | [openai_scientific_investigator.py](../src/weather_agent/openai_scientific_investigator.py)、[openai_debate_analyst.py](../src/weather_agent/openai_debate_analyst.py) |
| 发布门槛、连续状态、落库 | [validation.py](../src/weather_agent/validation.py)、[sequential.py](../src/weather_agent/sequential.py)、[repository.py](../src/weather_agent/repository.py) |
| 定时调用与评价 | [shadow.py](../src/weather_agent/shadow.py)、[replay.py](../src/weather_agent/replay.py)、[learning.py](../src/weather_agent/learning.py) |

## 7. 接入验收清单

这是新接入/迁移的验收要求，不代表现有测试已经全部覆盖。测试公共行为和失败结果，
不要只断言配置字符串或复制实现逻辑。已有公共缺口必须明确处理，不能用城市特例掩盖。

| 检查 | 必须展示的结果 | 现有测试入口 |
| --- | --- | --- |
| 机场身份 | 新站与配置一致；未知站拒绝；其他机场不进入目标站温度证据；关键事实有核验记录 | `test_profiles.py`、`test_models.py` |
| 日期与任务 | 按机场当地日判断，覆盖 UTC 跨日和适用时的夏令时；不同日期/阈值不串任务 | `test_service.py`、`test_models.py`，按需要补充 |
| 严格阈值 | 等于阈值不算跨越；整数任务要求下一整数；已跨越不能因降温反转；追回需求从当前温度计算 | `test_service.py` |
| 来源路由 | 选择正确卫星与雷达；不调用其他机场METAR、覆盖外或不适用的来源；关闭必需来源仍报告缺口 | `test_cli_station_sources.py` |
| 调查与补采 | Python预取和有界补采受预算；正式Investigator没有采集工具；失败形成缺口；空结果不当成功；互补部分结果按累计账本收敛；新证据触发派生重算 | `test_investigation.py`、`test_openai_scientific_investigator.py`、`test_scientific_threshold_workflow.py` |
| 时间与质量 | 未来/陈旧/缺测产品不误满足门槛；视觉失败或陈旧图像不冒充有效识云 | 对应 provider 测试、`test_service.py` |
| 同站相似日 | 历史路径按同一当地时刻截断；候选阶段不包含后续温度或日最高；模型只能选择Python候选ID；选择冻结后只揭示入选日；Python生成同截点差异；不可比较维度显式保留；研究员和Manager必须评价适用性；历史结果不独立发布；重复任务只增量补抓 | `test_metar_analogs.py`、`test_openai_scientific_investigator.py`、`test_openai_debate_analyst.py`、`test_scientific_threshold_workflow.py` |
| 模型能力 | 文本端点能稳定返回结构化结果，视觉端点能读取测试图；超时、502和畸形JSON有限重试后明确失败，不映射为NO | `model-check`、`vision-check`和一轮真实正式任务（显式付费验收） |
| 完整公共链 | 正式入口实际经过 Investigator、CaseFile、两侧、Manager、Python 校验；两侧无取数工具并共用案卷 | `test_scientific_threshold_workflow.py`、`test_openai_debate_analyst.py` |
| 引用与资格 | 虚构 ID 拒绝；研究员/Manager 引用限于案卷；缺必需证据、必要引用或当日实况锚点时阈值资格为 false；历史资料不能独立发布 | `test_service.py`、辩论与调查器测试 |
| 科学案卷 | 显式现象分类及参考质量；四类竞争假设齐全；因果未决不强填因果链；旧V1记录可读 | `test_models.py`、`test_openai_scientific_investigator.py` |
| 多轮与审计 | 相同任务能解释维持/变化；不同任务不污染状态；成功和失败可追踪；调试不污染正式状态；重试不重复发布 | `test_sequential.py`、`test_shadow.py`、工作流测试，按需要补充 |
| 阈值评价 | 按同一观测口径与核验结果评价命中、弃权及跨轮变化；不拿档位回放冒充阈值验证 | `test_replay.py`、`test_learning.py`，需补充阈值专用覆盖 |
| 跨机场回归 | 新站和至少一个来源体系不同的既有站复用同一公共流程，既有支持站的测试均通过 | 全部离线测试 |

在 `agents/weather-agent/` 内，使用已安装项目依赖的虚拟环境运行。例如 Windows：

```powershell
.\.venv\Scripts\python.exe -m pytest -q tests/test_profiles.py tests/test_cli_station_sources.py tests/test_scientific_threshold_workflow.py tests/test_openai_debate_analyst.py tests/test_service.py
.\.venv\Scripts\python.exe -m pytest -q
```

Linux/macOS 对应解释器为 `.venv/bin/python`。上述命令运行现有离线测试；通过它们
不等于自动覆盖整张清单。新增能力应补相应行为用例，并在交付中列出未覆盖项。
纯文档修改只需检查链接、配置描述和变更范围，不要求为文档新增镜像测试。

真实来源与真实模型的验证单独安排，使用隔离数据库和资产目录；不得在验收脚本中
隐式请求付费模型、修改生产策略或下单。代码迁移通过不等于预测效果已经验证，
后者还需积累按冻结时刻保存的调查和按同口径核验的日终结果。

## 8. 接入交付记录模板

每次新增或迁移在 PR/交付说明中填写以下信息；有缺口时填写具体原因，不能只勾选通过。

```text
机场 / 任务口径：
身份与覆盖核验：来源、核验日期、时区、观测站、历史站号
站点策略版本 / 公共协议与决策版本：
证据计划：必需、条件必需、辅助来源，部署开关与缺失处理
气候机制：当地/季节重点及其可观测证据
实现范围：仅配置 / 共享适配器扩展 / 既有站迁移
公共链验证：正式入口、冻结案卷、两侧研究、Manager、Python 门槛
多轮与失败验证：任务隔离、超时、重试、质量降级、审计
测试：命令、结果、跨机场覆盖、未覆盖项
当前状态：配置完成 / 离线链路验证 / 真实来源验证 / 阈值效果验证
已知缺口与下一步：
```

## 9. 公共协议如何演进

“公共协议固定”指机场接入不得擅自改变角色、事实边界或判定语义，不是禁止修复
缺陷和优化执行。当工作明确涉及公共协议变更时，先说明影响的任务与兼容边界，
同步更新本文及相关策略/决策/案卷版本，并提供跨机场回归和旧记录处理方式。
不要把架构变化隐藏在某个城市的 Prompt 或 JSON 中。

SBGR、SAEZ、ZHHH、ZUUU、ZUCK、ZSPD、ZSQD、RKSI、RKPK、UUWW、LLBG、FACT和KDAL已提供从正式入口开始的跨来源离线验收实例；
北京提供公共角色与流程的实现参考，不提供所有城市通用的气象假设。
