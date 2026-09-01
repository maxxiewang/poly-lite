# LEMD v4 科学阈值工作流迁入记录

状态：**代码接入、离线主链及一次真实白天完整模型链验收完成。**

## 任务与实现范围

- 机场：LEMD；时区：`Europe/Madrid`，按机场当地日期创建任务。
- 事件：本站当日有效METAR最高温严格超过显式整数摄氏度阈值。
- 站点策略：`lemd-v3` → `lemd-v4`，显式设置
  `scientific_threshold_debate`。
- 复用公共`ScientificThresholdWorkflowService`、Scientific Investigator、冻结
  CaseFile、超过/不超过双侧研究、Threshold Manager、Python校验和原子存储；没有
  新增马德里专属Agent或编排服务。
- 机场身份、坐标、NCEI站号、邻站和气候参数沿用既有v3配置；本次迁移未重新核验
  这些外部事实，也不把离线夹具描述为真实观测。

## 保留的马德里策略

| 类别 | LEMD工作方案 |
| --- | --- |
| 本站与区域 | LEMD METAR/TAF；LETO、LEGT、LECU只作区域气团与风场证据 |
| 卫星 | EUMETSAT Meteosat/MTG FCI；不调用Himawari或GOES |
| 确定性分析 | 当地07时历史锚点、太阳窗口、升温斜率、露点差、风向变化和追回能力 |
| 气候机制 | 干燥高原边界层、晚至16时附近的峰值、冷暖平流、风向突变、高云/尘雾/对流中断 |

必需证据保持为本站观测、预报背景、历史基线、太阳窗口、实测升温状态、追回能力和
`satellite_scene`。不增加北京专属的JAXA点位CLOT或定量SWR门槛。

视觉采用条件门槛：当TAF、本站METAR或上游网络出现对流、降水、限温云或边界风险
时，`satellite_scene`必须`semantic_status=SUCCEEDED`且被正式结论引用；稳定日仍需
Meteosat场景证据，但可以在没有语义视觉时保留原有降级策略。

## 离线验收

`tests/test_lemd_threshold_workflow.py`从正式CLI工厂启动公共科学链，仅替换外部HTTP和
模型返回；证据路由、确定性派生、调查账本、冻结案卷、双侧/Manager、Python发布
门槛和SQLite存储保持真实。覆盖：

- LEMD正式入口实际调用航空、邻站和Meteosat，并运行四个模型角色；
- 两侧与Manager只读同一冻结案卷，严格`>`所需温度和当前追回量由Python计算；
- Meteosat、历史基线或风险日语义视觉缺失时固定`WITHHELD`；
- 稳定日保留条件视觉策略；Meteosat首次预取失败后可在预算内补采；
- 未传`--threshold-c`时在任何外部数据或模型调用前拒绝。

相关路由测试同时确认LEMD工具目录只有邻站和Meteosat，不注册Himawari、GOES或雷达。
完整离线测试结果和真实探针结果以交付说明为准。

## 运行与未完成项

```powershell
.\.venv\Scripts\weather-agent.exe --config config/weather-agent.local.toml analyze `
  --station LEMD --threshold-c 30 --vision
```

示例阈值必须替换为本次实际任务门槛。真实验收应使用隔离数据库和资产目录；若历史
基线或必需来源缺失，工作流可以完成但必须返回`WITHHELD + null`，不得降级成`NO`。

当前尚未完成阈值命中/弃权/翻转专用评价，也未证明视觉判断或天气预测准确率。迁移
不修改公共协议、不启用交易，也不把一次真实调用成功描述为长期生产可靠性。

## 真实验收记录

2026-09-01 以隔离数据库运行 LEMD 当地当日严格 `>32°C` 任务，先同步 2021–2025
年 NCEI 历史 METAR（79,909 条），再启用 DeepSeek 文本与视觉模型运行正式入口。
本站、TAF、LEGT/LETO、ICON 显式运行、Meteosat 场景及语义视觉均进入同一冻结案卷；
Scientific Investigator、超过/不超过双侧研究和 Threshold Manager 全部成功，Python
发布校验返回 `RELEASED`。最终报告为 `YES / EXCEEDS_THRESHOLD / MEDIUM`，严格大于
32°C 所需正式报温由 Python 固定为 33°C；运行时本站最新 30°C，尚需升温 3°C。

本次也暴露并修复两个 DeepSeek 兼容问题：Responses 官方支持的
`reasoning.effort=none` 原先被配置校验误拒绝；模型偶尔在结构化对象外增加说明和
单个 `json` 围栏。兼容层现在只提取唯一围栏对象并继续执行原 Pydantic 严格校验，
不接受多个对象，也不放宽字段、证据引用或发布资格。
