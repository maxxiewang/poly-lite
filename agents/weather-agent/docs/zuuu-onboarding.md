# ZUUU v2 科学阈值工作流接入记录

状态：**Station Profile、公共链、HTTP入口、历史基线及点位/区域JAXA已验证；视觉、完整模型链和预测效果尚未验收。**

## 任务与公共架构

- 机场：ZUUU成都双流国际机场；时区`Asia/Shanghai`；使用机场当地日期。
- 事件：本站当日有效METAR最高温是否严格超过显式摄氏度阈值；例如`>31℃`
  要求至少报告32℃。
- 站点策略：`zuuu-v2`，从首次接入就使用`scientific_threshold_debate`，没有创建
  过渡性的成都`single_analyst`分支。
- 正式入口复用`ScientificThresholdWorkflowService`、Scientific Investigator、
  CaseFile V2、两侧阈值研究员、Threshold Manager和Python发布校验，没有新增
  成都专属编排或模型角色。

## 身份与上游核验

2026-09-01使用以下官方上游进行只读核验：

- [Aviation Weather Center METAR API](https://aviationweather.gov/api/data/metar)：
  ZUUU、ZUTF、ZUCK和ZUGY均返回近期结构化METAR；
- [Aviation Weather Center TAF API](https://aviationweather.gov/api/data/taf)：
  ZUUU返回有效TAF；
- [NOAA NCEI Global Hourly](https://www.ncei.noaa.gov/data/global-hourly/)：
  `56294099999`的2025年文件含`FM-15`、ZUUU原始METAR和双流站身份。

写入配置的ZUUU位置为30.576、103.95，海拔494米；NCEI文件给出更精细位置
30.578528、103.947086和495.3米，差异属于上游元数据精度，不在运行时混改机场身份。

邻站策略：

| 机场 | 用途 | 限制 |
| --- | --- | --- |
| ZUTF成都天府 | 成都平原近邻一致性、云雨和边界传播 | 不能替代ZUUU结算最高温 |
| ZUCK重庆江北 | 东侧盆地区域背景和传播方向 | 距离较远，不直接比较整数最高温 |
| ZUGY贵阳龙洞堡 | 东南侧气团和云雨背景 | 海拔约1130米，温度不能与ZUUU直接等同 |

公共`UpstreamSurfaceNetworkEnricher`仍按ZUUU实时风向、新鲜度和方向选择上游站；
配置邻站不代表每轮三站都具有气象代表性。缺少新鲜区域报文时保留证据缺口。

## 成都证据与机制策略

成都没有复制武汉策略。ZUUU v2优先检查：

1. 四川盆地西部低云、雾霾和夜间逆温何时消散；
2. 连续云隙是否形成可持续SWR恢复，而不是一次短时透光和整数METAR跳升；
3. 高湿、近期降水和弱风条件下的蒸发潜热与混合效率；
4. 午后积云、对流、降水或冷池是否重新中断升温；
5. ZUTF近邻一致性及ZUCK/ZUGY方向上的区域传播。

正式发布需要以下证据组：`surface_observation`、`forecast_context`、
`radiation_cloud`、`surface_radiation`、`satellite_region`、`satellite_scene`、
`baseline_comparison`、`solar_window`、`observed_heating_status`、
`recovery_capacity`和`upstream_surface_network`。

合格标量SWR是硬门槛；CLOT缺失仅可由“新鲜VIS/TIR + 合格SWR + 高置信视觉晴空”的
公共确定性规则替代。Himawari区域场景必须完成视觉语义分析且被
正式结论引用。CAVOK、NSC、渲染图亮度、NWP或历史基线都不能单独证明辐射充分并发布
YES/NO。缺任一必需证据时允许完成调查，但返回`WITHHELD + answer=null`。

## 调用方式

CLI：

```bash
.venv/bin/weather-agent --config config/weather-agent.local.toml analyze \
  --station ZUUU --threshold-c 31 --vision \
  --request-id nextjs-zuuu-20260901-gt31
```

HTTP：

```http
POST /v1/weather/tasks
Content-Type: application/json

{
  "request_id": "nextjs-zuuu-20260901-gt31",
  "station": "ZUUU",
  "threshold_c": 31
}
```

`threshold_c=31`固定解释为严格`>31℃`，即ZUUU当日有效METAR必须至少出现32℃。
HTTP幂等、状态轮询和`RELEASED + YES/NO`语义与北京、武汉完全相同。

## 离线验收

执行：

```bash
.venv/bin/python -m pytest -q
```

当前全量结果：**221 passed**。测试使用临时数据库且禁止真实HTTP和付费模型调用。

`tests/test_zuuu_threshold_workflow.py`验证：

- 正式`cli._analyze`实际构造Scientific Investigator、两个无取数工具的阈值研究员和
  Threshold Manager；四角色只读同一冻结CaseFile；
- Python预取航空报文、ZUTF/ZUCK/ZUGY邻站、JAXA点位、Himawari区域图和显式NWP；
- 成都当地日期、严格GT下一整数、从当前温度计算剩余升温和SQLite任务审计正确；
- 缺TAF、历史基线、区域网络、标量SWR、区域图或视觉语义时均扣留YES/NO；
- 未提供阈值时在任何采集和模型调用前拒绝。

配置、来源路由和HTTP测试另外验证ZUUU已进入`SUPPORTED_STATIONS`、使用Himawari工具
计划并可由`POST /v1/weather/tasks`提交。

## 尚未完成

- 2021—2025 NCEI历史已同步到配置数据库（39,920条），实时基线可生成184个有效
  相近日序样本；真实JAXA点位SWR已验证。2026-09-01真实区域抓取取得五类产品共
  11帧，质量为`USABLE_WITH_FALLBACK`且没有产品缺失。视觉语义和完整模型任务仍须
  在合格模型供应商上逐项验收。
- 没有积累ZUUU真实阈值任务的命中、弃权和跨轮翻转数据，不能宣称预测准确率已经验证。
- 没有配置成都雷达来源；TAF或卫星对流迹象不能描述成雷达已经确认降水、冷池或阵风锋。
- ZUCK现已作为独立主任务站接入；它在ZUUU案卷中仍只是一条区域证据，两个机场的
  CaseFile和最终裁决不能互相替代。
