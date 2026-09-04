# ZUCK v4 科学阈值工作流接入记录

状态：**Station Profile、公共链、HTTP入口及点位/区域JAXA已验证；视觉、完整模型链和预测效果尚未验收。**

## 任务与公共架构

- 机场：ZUCK重庆江北国际机场；时区`Asia/Shanghai`；使用机场当地日期。
- 事件：本站当日有效METAR最高温是否严格超过显式摄氏度阈值；例如`>34℃`
  要求至少报告35℃。
- 站点策略：`zuck-v4`，首次接入即使用`scientific_threshold_debate`。
- 复用公共Scientific Investigator、CaseFile V3、两个阈值研究员、Threshold Manager、
  Python发布校验和SQLite审计；没有重庆专属编排或模型角色。

## 身份与来源核验

2026-09-01通过以下官方上游完成只读核验：

- [Aviation Weather Center METAR API](https://aviationweather.gov/api/data/metar)：
  ZUCK有近期结构化METAR；
- [Aviation Weather Center TAF API](https://aviationweather.gov/api/data/taf)：
  ZUCK返回有效TAF；
配置采用AWC位置29.718、106.639和海拔416米。

ZUCK是唯一温度判断站。v4移除了跨城市邻站METAR；区域传播依赖ZUCK本站风温湿
变化及Himawari空间云场，不再使用成都或贵阳温度推断重庆阈值。

## 重庆证据与机制策略

ZUCK没有复制ZUUU。重庆优先检验：

1. 四川盆地东部高湿、低云霾层和山地云的消散与再生；
2. 丘陵河谷风、坡风和局地热储存，避免把所有风向变化解释为大尺度平流；
3. 连续CLOT/SWR和区域卫星序列能否证明持续放晴，而不是单次云隙升温；
4. 午后山地积云、雷暴、降水冷池或外流边界是否封顶；

正式证据门槛包括：`surface_observation`、`forecast_context`、`radiation_cloud`、
`surface_radiation`、`satellite_region`、`satellite_scene`和`solar_window`。

合格标量SWR和成功的视觉语义是硬门槛。CLOT缺失仅可由公共确定性规则替代——新鲜
VIS/TIR + 合格标量SWR 最近均值 ≥500 W/m² + 视觉 `focus_obstruction ∈ {CLEAR, PARTIAL}`
且 `confidence ≥ MEDIUM`。JAXA CLOT 在晴空像素常为填充值（-327.66 或 nan），晴空日
天然缺值，替代规则必须实际可达成。CAVOK/NSC、渲染图亮度、TAF、
其他机场温度不进入正式证据。阈值裁决按证据占优下判断，反方情景未被 100% 排除、
因果归因 `UNRESOLVED`、可选产品缺失或置信度非 HIGH 均不单独构成弃权理由。缺失任一
必需证据时工作流仍可保存调查，但外部返回`decision=WAIT`，并在`audit`中保留完整缺口。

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
- Python预取ZUCK航空报文、JAXA点位和Himawari区域图；
- 重庆当地日期、严格GT下一整数、剩余升温和任务审计正确；
- 缺TAF、区域网络、标量SWR、区域图或视觉语义时扣留答案；
- 缺阈值时在采集和模型调用前拒绝。

配置、来源路由和HTTP测试另外验证ZUCK已进入
`SUPPORTED_STATIONS`并可提交统一任务。

## 尚未完成

- 真实JAXA点位SWR已验证。2026-09-01真实区域抓取取得五类产品共
  11帧，质量为`USABLE_WITH_FALLBACK`且没有产品缺失。视觉语义和完整模型任务仍须
  在合格模型供应商上逐项验收，不能宣称重庆云场识别已通过生产验收。
- 没有积累ZUCK冻结任务的阈值命中、弃权和跨轮翻转数据；预测准确率尚未验证。
- 没有重庆雷达来源；卫星或TAF的对流迹象不能描述成雷达已经确认降水、冷池或阵风锋。
- 由于缺少东侧近邻公开报文，来自东侧的边界判断必须在CaseFile中保留空间证据限制。
