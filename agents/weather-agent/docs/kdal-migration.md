# KDAL v4 科学阈值工作流迁入记录

状态：**代码接入与离线主链验证完成；尚未进行本次迁入的真实来源、付费模型或预测效果验证。**

## 任务与实现范围

- 机场：KDAL 达拉斯爱田机场（Dallas Love Field）；时区 `America/Chicago`，按机场当地日期创建任务。
- 事件：本站当日有效 METAR 最高温严格超过显式摄氏度阈值；例如 `>35℃` 要求至少报告 36℃。
- 站点策略从 `kdal-v3` 迁入公共链，当前为 `kdal-v4`；架构从默认 `single_analyst`
  显式迁入 `scientific_threshold_debate`。
- 复用 `ScientificThresholdWorkflowService`、Scientific Investigator、冻结 CaseFile、
  超过/不超过双侧研究、Threshold Manager、Python 校验和原子存储；没有新增达拉斯专属
  Investigator、研究员、Manager 或编排服务。
- 机场身份、坐标和气候参数沿用既有配置；本次迁移未重新对外核验这些外部事实，
  也不把离线夹具描述为真实观测。

## 保留的达拉斯策略

| 类别 | KDAL 工作方案 |
| --- | --- |
| 本站事实 | 仅 KDAL METAR/TAF；其他机场温度不进入正式阈值证据 |
| 卫星 | NOAA GOES-East 区域图与公共 `satellite_scene`；不调用 Himawari 或 Meteosat |
| 雷达 | NWS RIDGE II KFWS 反射率与公共 `radar_scene`；不把 TAF 对流风险描述为雷达实测 |
| 确定性分析 | 太阳窗口、升温斜率、露点差和风向变化 |
| 气候机制 | 午后峰值、强辐射与混合层、干湿气团转换、干线/冷锋、雷暴冷池与阵风锋 |

必需证据为 `surface_observation`、`forecast_context`、`solar_window`、
`satellite_scene` 和 `radar_scene`。不增加北京专属的 JAXA 点位 CLOT/定量 SWR 门槛。

视觉保留条件门槛：当 TAF、本站 METAR 或雷达场景出现对流、降水、限温云或边界风险时，
`satellite_scene` 与 `radar_scene` 都必须 `semantic_status=SUCCEEDED` 且被正式结论引用；
晴空稳定日可以没有视觉语义，但仍需卫星与雷达场景证据。推荐真实分析启用 `--vision`，
不能用该选项代替质量验收。

## 离线验收

`tests/test_kdal_threshold_workflow.py` 从正式 CLI 工厂启动公共科学链，仅替换外部 HTTP
和模型返回；证据路由、确定性派生、调查账本、冻结案卷、双侧/Manager、Python 发布门槛
和 SQLite 存储保持真实。覆盖：

- KDAL 正式入口实际调用本站航空、GOES-East 和 KFWS 雷达，并运行四个模型角色；
- 两侧与 Manager 只读同一冻结案卷，严格 `>` 所需温度和当前追回量由 Python 计算；
- 缺 GOES、缺雷达或风险日视觉语义失败时外部固定为 `WAIT`；
- 稳定日保留条件视觉策略；GOES 或雷达首次预取失败后可在预算内补采；
- 未传 `--threshold-c` 时在任何外部数据或模型调用前拒绝；
- 同一冻结时刻的不同阈值分别冻结任务与调查，不串用最终裁决；虚构引用拒绝发布。

相关路由测试同时确认 KDAL 动态工具目录只有 GOES 与 KFWS 雷达，不注册其他机场 METAR、
Himawari、Meteosat。HTTP 任务接口已接受 KDAL 并沿用 `decision=YES/NO/WAIT` 语义。

## 运行与未完成项

```bash
.venv/bin/weather-agent --config config/weather-agent.local.toml analyze \
  --station KDAL --threshold-c 35 --vision
```

示例阈值必须替换为本次实际任务门槛。真实验收应使用隔离数据库和资产目录；若必需来源
缺失，工作流可以完成但必须返回 `decision=WAIT`，不得降级成 `NO`。

当前尚未完成阈值命中/弃权/翻转专用评价，也未证明视觉判断或天气预测准确率。迁移不修改
公共协议、不启用交易，也不把一次真实调用成功描述为长期生产可靠性。

## 接入交付记录

```text
机场 / 任务口径：KDAL；本站当日有效 METAR 最高温严格 > 显式摄氏度阈值
身份与覆盖核验：沿用既有配置（America/Chicago、GOES-East、KFWS 雷达），本次未重新对外核验
站点策略版本 / 公共协议与决策版本：kdal-v4 / scientific-threshold-debate-v8、scientific-case-file-v9
证据计划：必需 surface_observation、forecast_context、solar_window、satellite_scene、radar_scene；
          风险日要求 satellite_scene 与 radar_scene 语义成功，稳定日保留条件视觉门槛
气候机制：午后峰值、强辐射与混合层、干湿气团转换、干线/冷锋、雷暴冷池与阵风锋
实现范围：既有站迁移（single_analyst -> scientific_threshold_debate）
公共链验证：正式入口、冻结案卷、两侧研究、Manager、Python 门槛（离线通过）
多轮与失败验证：任务隔离、超时重试、质量降级、审计（离线通过）
测试：.venv/bin/python -m pytest -q（全部通过），跨机场覆盖见 test_kdal_threshold_workflow.py
当前状态：配置完成 / 离线链路验证
已知缺口与下一步：真实 GOES/航空/雷达来源、付费视觉与完整模型链待生产验收；
                  阈值命中/弃权/翻转评价尚未完成；WeatherAnalysisService 旧入口可另行审计删除
```
