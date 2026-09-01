# ZUCK v2 科学阈值工作流接入记录

状态：**Station Profile、公共链、HTTP入口、历史基线及点位/区域JAXA已验证；视觉、完整模型链和预测效果尚未验收。**

## 任务与公共架构

- 机场：ZUCK重庆江北国际机场；时区`Asia/Shanghai`；使用机场当地日期。
- 事件：本站当日有效METAR最高温是否严格超过显式摄氏度阈值；例如`>34℃`
  要求至少报告35℃。
- 站点策略：`zuck-v2`，首次接入即使用`scientific_threshold_debate`。
- 复用公共Scientific Investigator、CaseFile V2、两个阈值研究员、Threshold Manager、
  Python发布校验和SQLite审计；没有重庆专属编排或模型角色。

## 身份与来源核验

2026-09-01通过以下官方上游完成只读核验：

- [Aviation Weather Center METAR API](https://aviationweather.gov/api/data/metar)：
  ZUCK、ZUUU、ZUTF和ZUGY均有近期结构化METAR；
- [Aviation Weather Center TAF API](https://aviationweather.gov/api/data/taf)：
  ZUCK返回有效TAF；
- [NOAA NCEI Global Hourly](https://www.ncei.noaa.gov/data/global-hourly/)：
  `57516099999`的2025年文件包含`FM-15`和ZUCK原始METAR。

配置采用AWC位置29.718、106.639和海拔416米；NCEI文件给出29.719217、106.641678、
416.05米。两者为同一江北站的不同元数据精度，运行时不混用成两个站点。

当前公开航空报文中没有找到可稳定依赖的重庆东侧近邻站，因此区域地面策略是：

| 机场 | 用途 | 限制 |
| --- | --- | --- |
| ZUUU成都双流 | 西侧盆地气团、云雨和边界传播 | 距离较远，不能替代ZUCK最高温 |
| ZUTF成都天府 | 西侧区域一致性的第二观测 | 与ZUUU相关，不能冒充独立供应商验证 |
| ZUGY贵阳龙洞堡 | 南侧气团和云雨背景 | 海拔约1130米，温度不可直接与ZUCK等同 |

因此重庆比成都更依赖Himawari空间云场。邻站网络是区域佐证，不会把成都两站的温度
平均成重庆温度；公共上游选择仍按ZUCK实时风向、新鲜度和方向执行。

## 重庆证据与机制策略

ZUCK没有复制ZUUU。重庆优先检验：

1. 四川盆地东部高湿、低云霾层和山地云的消散与再生；
2. 丘陵河谷风、坡风和局地热储存，避免把所有风向变化解释为大尺度平流；
3. 连续CLOT/SWR和区域卫星序列能否证明持续放晴，而不是单次云隙升温；
4. 午后山地积云、雷暴、降水冷池或外流边界是否封顶；
5. 西侧ZUUU/ZUTF及南侧ZUGY是否支持气团、云雨或边界传播情景。

正式证据门槛包括：`surface_observation`、`forecast_context`、`radiation_cloud`、
`surface_radiation`、`satellite_region`、`satellite_scene`、`baseline_comparison`、
`solar_window`、`observed_heating_status`、`recovery_capacity`和
`upstream_surface_network`。

合格标量SWR和成功的视觉语义是硬门槛。CLOT缺失仅可由“新鲜VIS/TIR + 合格SWR +
高置信视觉晴空”的公共确定性规则替代。CAVOK/NSC、渲染图亮度、TAF、NWP、
历史基线或远端邻站都不能独自发布YES/NO。缺失任一必需证据时工作流仍可保存调查，
但返回`WITHHELD + answer=null`。

## 调用方式

CLI：

```bash
.venv/bin/weather-agent --config config/weather-agent.local.toml analyze \
  --station ZUCK --threshold-c 34 --vision \
  --request-id nextjs-zuck-20260901-gt34
```

HTTP：

```http
POST /v1/weather/tasks
Content-Type: application/json

{
  "request_id": "nextjs-zuck-20260901-gt34",
  "station": "ZUCK",
  "threshold_c": 34
}
```

`threshold_c=34`表示严格`>34℃`，即ZUCK当日有效METAR必须至少出现35℃。

## 离线验收

执行`.venv/bin/python -m pytest -q`，当前结果：**221 passed**。测试使用临时数据库，
不调用真实HTTP或付费模型。

盆地机场参数化验收位于`tests/test_zuuu_threshold_workflow.py`，分别以ZUUU和ZUCK的
真实Station Profile运行同一公共代码，验证：

- ZUCK正式入口生成Scientific Investigator、两侧研究员和Threshold Manager；
- 两侧研究员没有取数工具，四角色共享同一冻结CaseFile；
- Python预取ZUCK航空报文、ZUUU/ZUTF/ZUGY邻站、JAXA点位、Himawari区域图和显式NWP；
- 重庆当地日期、严格GT下一整数、剩余升温和任务审计正确；
- 缺TAF、历史基线、区域网络、标量SWR、区域图或视觉语义时扣留答案；
- 缺阈值时在采集和模型调用前拒绝。

配置、来源路由、`opportunity`传参和HTTP测试另外验证ZUCK已进入
`SUPPORTED_STATIONS`并可提交统一任务。

## 尚未完成

- 2021—2025 NCEI历史已同步到配置数据库（39,904条），实时基线可生成184个有效
  相近日序样本；真实JAXA点位SWR已验证。2026-09-01真实区域抓取取得五类产品共
  11帧，质量为`USABLE_WITH_FALLBACK`且没有产品缺失。视觉语义和完整模型任务仍须
  在合格模型供应商上逐项验收，不能宣称重庆云场识别已通过生产验收。
- 没有积累ZUCK冻结任务的阈值命中、弃权和跨轮翻转数据；预测准确率尚未验证。
- 没有重庆雷达来源；卫星或TAF的对流迹象不能描述成雷达已经确认降水、冷池或阵风锋。
- 由于缺少东侧近邻公开报文，来自东侧的边界判断必须在CaseFile中保留空间证据限制。
