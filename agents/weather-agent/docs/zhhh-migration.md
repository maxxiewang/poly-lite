# ZHHH v3 科学阈值工作流迁入记录

状态：**公共链、历史基线及真实JAXA天气来源已验证；当前配置的兼容模型端点未通过完整生产验收，预测效果尚未验证。**

## 任务与公共架构

- 机场：ZHHH武汉天河国际机场；时区`Asia/Shanghai`；使用机场当地日期。
- 事件：本站当日有效METAR最高温是否严格超过显式摄氏度阈值；例如`>30℃`
  要求至少报告31℃。
- 站点策略从`zhhh-v1`迁入公共链，当前为`zhhh-v3`；架构从默认`single_analyst`迁入
  `scientific_threshold_debate`。
- 正式入口复用`ScientificThresholdWorkflowService`：Scientific Investigator冻结
  CaseFile V2，两个无取数工具的阈值研究员只读同一案卷，Threshold Manager裁决，
  Python执行严格GT、引用、证据质量与发布资格校验。
- 未新增武汉专属Investigator、研究员、Manager或编排服务；武汉差异只进入版本化
  Station Profile、证据要求和气候机制说明。

## 武汉证据计划

| 类别 | ZHHH v3策略 |
| --- | --- |
| 本站事实 | ZHHH METAR时序和TAF；TAF只提供未来情景，不替代本站实测 |
| 定量能量 | JAXA Himawari点位CLOT和合格的标量SWR；负填充值、陈旧值和渲染PNG不能满足定量门槛 |
| 区域云场 | Himawari区域VIS/TIR/云产品序列和公共`satellite_scene`视觉分析 |
| 区域地面 | ZHEC、ZSOF、ZGHA邻站METAR及公共上游网络派生；邻站不替代ZHHH结算观测 |
| 历史与太阳 | NCEI相近日序基线、太阳窗口、本站升温状态和追回能力；历史只是参考，不是今日事实 |
| 未来背景 | 启用时采集显式NWP运行；模型共识不能单独发布YES/NO |

ZHHH v3把`surface_observation`、`forecast_context`、`radiation_cloud`、
`surface_radiation`、`satellite_region`、`satellite_scene`、`baseline_comparison`、
`solar_window`、`observed_heating_status`、`recovery_capacity`和
`upstream_surface_network`设为正式任务必需证据。标量SWR是硬产品门槛；CLOT通常仍需
存在，只有点位SWR合格、VIS/TIR新鲜且视觉高置信确认机场焦点晴空时，Python才允许
清空场景替代缺失CLOT；
`satellite_scene`必须达到`semantic_status=SUCCEEDED`并被正式结论引用。

这个门槛有意不同于SBGR的条件视觉策略。武汉当前任务重点是高湿、云雨、积云/对流
发展及降水后蒸发冷却，且用户要求图像分析进入正式证据链，因此未把视觉失败降级为
可正式发布。缺少任何必需证据时工作流仍可完成调查，但顶层固定返回
`publication_status=WITHHELD`和`answer=null`。

## 身份和邻站核验边界

2026-09-01通过[Aviation Weather Center METAR API](https://aviationweather.gov/api/data/metar)
核对ZHHH、ZHEC、ZSOF和ZGHA均有近期结构化METAR，并以API返回坐标写入配置：

- ZHHH：30.783, 114.205，海拔33米；
- ZHEC：30.3424, 115.0389；
- ZSOF：31.99, 116.965；
- ZGHA：28.18, 113.219。

这次核验只确认航空报文身份、坐标和当时的上游可见性，不证明未来供应商永远可用，
也不证明三个邻站在每种风场下都属于气象上游。公共`UpstreamSurfaceNetworkEnricher`
仍根据ZHHH本站实时风向、距离方向和新鲜度选择比较站；没有新鲜邻站时不得伪造区域结论。

## 旧路径处理

ZHHH正式`analyze`、`shadow-tick`和HTTP任务入口现在都会选择公共科学阈值链，且缺少
`threshold_c`会在采集或模型调用前拒绝。旧测试中把ZHHH当作`WeatherAnalysisService`
单分析员样例的引用已移除。

仓库不存在独立的武汉旧Agent模块可安全删除。`WeatherAnalysisService`和
`OpenAIWeatherAnalyst`仍被KDAL、LEMD使用，同时后者也是公共辩论分析器的模型适配
基础，因此本次没有为了“删除旧代码”而破坏其他机场。待KDAL、LEMD也完成迁移后，
才能单独审计并删除整个旧入口。

## 调用方式

CLI：

```bash
.venv/bin/weather-agent --config config/weather-agent.local.toml analyze \
  --station ZHHH --threshold-c 30 --vision \
  --request-id nextjs-zhhh-20260901-gt30
```

HTTP：

```http
POST /v1/weather/tasks
Content-Type: application/json

{
  "request_id": "nextjs-zhhh-20260901-gt30",
  "station": "ZHHH",
  "threshold_c": 30
}
```

`threshold_c=30`固定解释为严格`>30℃`，即本站METAR必须至少出现31℃。HTTP状态、幂等、
`RELEASED + YES/NO`和`WITHHELD + null`语义与北京完全一致。

## 离线验收结果

执行：

```bash
.venv/bin/python -m pytest -q
```

当前全量结果：**221 passed**。测试未调用真实模型或生产数据库。

新增的`tests/test_zhhh_threshold_workflow.py`从正式`cli._analyze`入口验证：

- 实际选择公共Scientific Investigator、两个阈值研究员和Threshold Manager；
- Python并行预取本站航空、邻站、JAXA点位、Himawari区域图和显式NWP工具；
- 四个模型角色使用同一冻结CaseFile，两侧研究员没有取数工具；
- 武汉当地日期、严格GT下一整数、从当前温度计算剩余升温和任务审计正确；
- 缺TAF、基线、邻站网络、标量SWR、区域图或视觉语义时均扣留YES/NO；
- 同一冻结时刻的不同阈值生成不同任务，不串用最终裁决；
- 缺阈值在任何外部采集或模型调用前拒绝。

HTTP测试另外验证ZHHH已被任务接口接受；来源路由测试验证武汉只注册邻站、Himawari
点位、Himawari区域图和显式NWP工具，不调用Meteosat、GOES或美国雷达。

## 2026-09-01真实链路验收

- 2021—2025 NCEI历史已同步到配置数据库；ZHHH共39,907条，实时任务生成184个
  有效相近日序样本的基线。
- 真实航空、邻站、显式NWP和JAXA点位链成功；连接池排队超时修复后，点位工具在
  验收任务中3.6秒完成。
- 真实Himawari区域VIS/TIR/SWR/CLOT/CLTP图序列可下载；自适应2×2拼图把机场从瓦片
  边缘移到图像内部。视觉语义曾成功完成，但兼容模型端点在其他轮次发生超时。
- 完整任务在Scientific Investigator文本调用处先后遇到畸形结构化JSON和连续502；
  独立`model-check`在两次有界尝试后得到`APITimeoutError`。生产HTTP会把它记为
  `FAILED`且不返回YES/NO。相同端点列出的`gpt-5.4`临时覆盖也在两次尝试后超时，
  因此不能只把问题归因于`gpt-5.5`别名；当前供应商仍不满足正式发布可用性。

## 尚未完成

- 更换或修复模型供应商后，须让`model-check`、`vision-check`和至少一轮正式ZHHH任务
  连续通过；一次偶然成功不算稳定性验收。
- 没有验证ZHHH阈值预测准确率、弃权率、跨轮翻转或收益；需要按冻结时刻积累真实任务，
  再用同一METAR口径日终核验。
- 当前没有武汉可用雷达供应商配置；不得把TAF对流风险或卫星云体描述成雷达已经确认
  的降水、冷池或阵风锋。
