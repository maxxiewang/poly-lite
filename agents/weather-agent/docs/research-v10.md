# V10 气象调查改造

## 规范要求

输入仍为已配置机场、机场当地日期和严格整数摄氏度阈值；主任务继续输出
`YES / NO / WAIT`。例如原有 `LEMD >36℃` 任务仍要求至少一次本站有效报告达到
37℃。市场的单值桶 NO 与天气任务的 NO 保持原有独立语义。

版本：`weather-analysis-contract-v9`、`weather-research-v1`、
`scientific-case-file-v10`、`scientific-threshold-debate-v10`。

公共链保留任务解析、Station Profile、Python 数据路由、冻结案卷、两侧研究、
Manager、Python 发布校验及独立审计。本次是公共调查协议演进，不更换机场身份或
结算口径，也不复制机场专属分析服务。

## 当前实现

1. Python 采集基础证据、预取配置来源并执行原有有界重试。
2. **物理初诊**通过独立的允许字段列表读取本站连续温湿风压、已采集卫星／雷达／
   辐射和太阳几何。输入不含阈值、TAF 内容、数值最高温、上一轮结论、市场价格或
   历史相似日结果。模型输出观测演变、竞争解释和最多三个不同类型的调查问题。
3. **一次补查**由 Python 执行：本站演变、云与辐射、TAF 对比、低层背景场。
   每个问题必须有待检验假设、支持特征和反证特征。已有资料直接读取；缺少的资料
   只能调用注册且本轮尚未尝试的供应商，并消耗同一个 `investigation_tool_budget`。
   已经失败的预取不会因模型提出问题而再进入另一轮重试。
4. 最终 Scientific Investigator 同时读取补查记录、原证据和严格任务。Python
   明确计算最新观测年龄、报告序列、TAF TX 的当地预报时刻、与实测之差以及是否提前
   达到 TX。模型必须评价这些比较，不把 TX、太阳正午或气候峰值时刻当作封顶规则。
5. 相似日选择在此阶段冻结；结果仍只在选择后揭示。新案卷不会因加入相似日走廊而
   降回旧版本。两侧和 Manager 仍只读最终同一份案卷。
6. Manager 必须输出 `threshold_reasoning`：决定性实时证据、已观测过程、剩余升温
   与严格阈值的关系、TAF 的作用／偏差、最强反证的回应及未决假设。决定性证据必须
   属于案卷且同时被列入支持证据；方向性结论不能只靠 TAF、太阳几何或历史结果。
7. 原 `/audit` 增加 `research_audit`、`scientific_assessments` 和
   `threshold_reasoning`；引用证据增加来源时间及具体事实。桌面和移动审计显示调查
   过程，桌面证据栏展开风温湿变化与卫星实际识云事实。旧记录缺少新增字段时可读取。

物理初诊和最终调查各有独立的 `stage_max_attempts` 模型操作预算，共享现有
`scientific_investigation` 阶段总超时。补查只有一批，不允许模型执行 HTTP 重试、
选择 URL、修改机场、修改冻结时刻或增加工具预算。首次诊断也增加了一次正常模型
调用；真实供应商耗时与费用仍需要运行审计衡量。

发布检查验证结构、来源与引用资格，不能证明因果解释正确或预测优于基线。
审计中的 `reliability_status=NOT_EVALUATED` 明确区分模型自评与统计可靠度。

## 可选 ECMWF 背景场

新增公共 `EcmwfBackgroundProvider`，通过 ECMWF IFS Open Data 的参数索引和 HTTP
Range 读取最近可选 00/12 UTC 运行的有界时效，解码本站最近网格的 2m 温度、10m 风、
总云量、累计短波能量及 850hPa 温度／风。它不把其他机场观测引入正式链。

```bash
pip install -e '.[nwp]'
```

在已有 TOML 的 `[weather]` 中显式启用：

```toml
nwp_background = true
nwp_timeout_seconds = 75
nwp_max_steps = 3
```

默认关闭；启用后只在 `BACKGROUND_FIELDS` 调查需要时调用，不加入无条件预取。
最多三个并发请求、默认最多64MiB GRIB内容，单字段最多8MiB，索引最多2MiB；
不支持范围请求、缺少／未来 Last-Modified、GRIB运行／参数／时效不匹配均明确失败。
模型初始化时间不能替代发布时间。原始 GRIB 按 SHA-256 归档，解码记录按机场、运行
和时效缓存，检查机场坐标；同站相同记录再次读取不重复下载。

`nwp_background` 的证据角色固定为 `FORECAST_GUIDANCE`，不能单独满足实时依据门槛。
当前不是机场校准预报：网格地形／海陆代表性、气压层可能位于地表以下、三小时时次、
有限预报窗口均保留限制。SSRD 保留累计 J/m²，不伪装成实测瞬时 W/m²，不自动施加
温度递减率、计算平流增温或宣称解出海风到站时间。

来源：[ECMWF Open Data](https://www.ecmwf.int/en/forecasts/datasets/open-data)、
[ecCodes Python](https://github.com/ecmwf/eccodes-python)。新增适配器只完成离线传输与
真实 GRIB 解码测试，尚未完成真实供应商可用性、延迟与区域效果验收。

## 冻结预测离线评分

新增无数据库、无联网、无模型调用的评分入口：

```bash
python -m weather_agent.threshold_evaluation --cases frozen-cases.jsonl --output evaluation.json
```

每行符合 `FrozenThresholdCase`。必须提供原始冻结时刻、证据可用时刻、策略／模型
版本、当天已观测最高温、预测方向、原始置信等级，以及日终同站整数 METAR 最高温、
明确核验来源、核验时间和 `settlement_verified=true`。可选 TAF／数字模型基线必须
同时带当时可用时间。禁止把市场桶、邻站温度或当天尚未结束时的最高温作为最终标签。

最小格式示例（仅说明结构，不是2026-09-06的真实结果）：

```json
{"task_id":"example-only","station":"FACT","local_date":"2026-09-06","as_of":"2026-09-06T11:45:00Z","latest_evidence_available_at":"2026-09-06T11:04:00Z","strategy_version":"scientific-threshold-debate-v10","model_name":"offline-example","threshold_c":26,"decision":"WAIT","confidence":"LOW","observed_maximum_c":26,"taf_reported_maximum_c":26,"taf_available_at":"2026-09-06T10:05:00Z","observation_contract":"station_local_day_integer_metar_strict_gt","verified_reported_maximum_c":27,"settlement_verified":true,"settlement_source":"EXAMPLE ONLY; replace with independently verified source","settlement_verified_at":"2026-09-07T00:00:00Z"}
```

输出错误 YES／NO、回答覆盖率、回答准确率、按置信等级的经验表现，以及与基线同
样本的纠错、引入错误、WAIT 放弃正确／错误基线次数。准确率与覆盖率先在机场日内
平均，再对机场日等权；诊断计数保留原始条数。另按机场、月份、当地时段、阈值是否
已跨越分组，避免重复调用和已实现事件夸大事前预测能力。只在输入有概率时计算
Brier，不把 MEDIUM／HIGH 转成概率。

评分器拒绝未来证据、未来基线、跨版本混评、重复任务和不一致的标签。它不能替代
对原始归档来源和原始模型输入的审查；`production_promotion_allowed=false` 固定，
不会修改站点策略、生产授权或下单。

## 尚未完成

- 尚无经过样本外验证的机场剩余升温概率分布和机制量化修正；没有把 LLM 的数值修正
  接入正式概率，也没有训练／校准新的温度模型。
- 尚未积累新版真实完整任务、日终标签、跨季节效果和新增模型调用的费用／延迟数据。
- 本轮修改内部分析及审计，任务输入、生产调用方原有 YES／NO／WAIT 消费方式、
  调度／缓存和交易授权规则保持原有协议；尚未实现新的持续采集调度或按效果报告
  强制执行的生产准入状态机。
- 仅运行离线测试，不使用生产数据库，不调用付费模型，不执行交易或部署重启。

## 验证记录

离线测试覆盖物理初诊隔离阈值与TAF、一次补查与共享预算、禁止重复供应商重试、
FACT TX时刻对比、卫星事实展示、冻结时间与缺口、真实GRIB单位解码、NWP范围下载
边界和缓存、日终标签与基线评分。公共工作流回归覆盖所有已配置机场及原有严格
阈值、相似日无前视、缺证据禁发和未知站拒绝；最终运行结果在本次交付中记录。
