# 机场当日最高温模型：阶段总结与跨站迁移设计

本文档记录 ZBAA 十年实验得到的有效结论、最终推荐模型、无泄漏协议和
迁移到其他机场时的实施要求。后续实验应以本文档为主，早期 LSTM 和
全字段模型保留为研究对照。

## 1. 最终选择

跨站迁移默认选择 **Wind-11 单一 LightGBM 残差模型**。

它不依赖旧 LSTM，也不依赖 125 个 METAR 派生字段。模型先接受 TAF
给出的当日最高温，再根据截至本地 12:00 的 METAR/SPECI 温度变化和
风场预测一个修正量：

```text
残差目标 = 当日实际最高温 - TAF 当日 TX

最终预测 = max(
    截至 12:00 已观测最高温,
    TAF 当日 TX + LightGBM 预测残差
)
```

同时保留两套必跑对照：

1. `TAF Direct`：直接使用因果可用的 TAF 当日 TX，并以已观测最高温
   作为下界；
2. `Core-8`：Wind-11 去掉三个风场字段后的极简模型。

143 字段 TAF+METAR+LSTM 融合模型在 ZBAA 2025 测试集达到
`0.731°C` MAE，是当前最高精度研究结果，但它结构复杂、依赖旧模型，
不作为跨站默认方案。

## 2. 业务任务定义

- 预测对象：机场所在时区自然日 `00:00-23:59` 内，全部有效
  METAR/SPECI 报告温度的最大值；
- 预测时刻：机场本地时间当日 `12:00`；
- METAR 输入：预测时刻及之前的 24 个固定小时；
- TAF 输入：预测时刻前已经签发并可合理认为已经到达的最新版本；
- 训练粒度：一个机场训练一个模型；
- 不删除雨天、雷暴天或异常天气日。

目标是预测完整自然日最高温，而不是只预测 12:00 之后的最高温。当天
12:00 前已经出现的最高温通过 `max_temperature_so_far_c` 进入模型并
作为最终预测下界。

## 3. 推荐架构

```mermaid
flowchart LR
    A["历史 TAF<br/>Routine / AMD / COR"] --> B["按决策时点选择<br/>因果可见版本"]
    B --> C["解析目标自然日 TX"]
    D["METAR + SPECI"] --> E["截至本地 12:00<br/>构造 24 小时状态"]
    C --> F["Wind-11 特征"]
    E --> F
    F --> G["LightGBM<br/>预测 TAF 残差"]
    G --> H["TAF TX + 残差"]
    E --> I["已观测最高温下界"]
    H --> J["最终当日最高温"]
    I --> J
```

模型配置：

- 模型：LightGBM 回归；
- 目标函数：L1；
- `num_leaves=7`；
- `learning_rate=0.02`；
- `min_data_in_leaf=35`；
- `lambda_l1=0.2`；
- `lambda_l2=2.0`；
- 固定 `1200` 轮；
- 缺失值由 LightGBM 原生处理；
- 不做随机日期切分。

## 4. Wind-11 输入字段

| 字段 | 含义 |
|---|---|
| `taf_last_target_tx_c` | 截止可用时间，最后一份明确指向目标自然日的 TAF TX |
| `max_temperature_so_far_c` | 当日截至 12:00 已观测最高温 |
| `temperature_c` | 12:00 当前温度 |
| `temperature_change_3h_c` | 当前温度相对 3 小时前的变化 |
| `temperature_change_12h_c` | 当前温度相对 12 小时前的变化 |
| `temperature_change_23h_c` | 当前温度相对约 24 小时前的变化 |
| `temperature_range_6h_c` | 最近 6 小时温度最大值减最小值 |
| `temperature_range_12h_c` | 最近 12 小时温度最大值减最小值 |
| `wind_speed_mps` | 当前风速 |
| `wind_direction_sin` | 风向周期编码的正弦分量 |
| `wind_direction_cos` | 风向周期编码的余弦分量 |

从原始数据角度，Wind-11 只依赖：

- TAF 的目标日 TX；
- METAR/SPECI 温度时间序列；
- 12:00 可见的风速和风向。

风向必须用正余弦编码，不能直接把 `0°` 和 `360°` 当作相距很远的数值。

## 5. 为什么没有保留大量天气字段

ZBAA 的实验说明，在已经知道 TAF TX 后，湿度、气压、云量和降水的大量
信息已经被预报员综合进 TX。这些字段在条件于 TX 和温度轨迹后新增信息
有限，并不代表它们在气象物理上没有作用。

2021-2024 滚动验证结果：

| 方案 | 字段数 | 平均 MAE | 误差大于 2°C |
|---|---:|---:|---:|
| Core-8 | 8 | 0.818°C | 95 天 |
| 降水增强 | 11 | 0.819°C | 93 天 |
| Wind-11 | 11 | 0.820°C | 83 天 |
| 气压增强 | 10 | 0.822°C | 89 天 |
| 湿度/露点增强 | 11 | 0.825°C | 89 天 |
| 云与能见度增强 | 11 | 0.825°C | 92 天 |
| 物理综合 | 20 | 0.830°C | 94 天 |
| 全字段 | 143 | 0.848°C | - |

Wind-11 的平均 MAE 相对 Core-8 仅增加约 `0.002°C`，但大于 `2°C`
的错误减少 12 天，大风天气 MAE 从 `0.796°C` 降至 `0.770°C`。
因此迁移默认使用 Wind-11；若新机场滚动验证显示风场无益，可退回
Core-8。

当前 TAF 降水和雷暴标志描述整份 TAF，并未完整解析
`FM/BECMG/TEMPO/PROB` 在目标日剩余时段的作用范围。在完成严格的
TAF 时段解析前，不把这些粗粒度标志放入默认模型。

## 6. TAF 数据处理规则

ZBAA 原始 TAF：

- 数据源：OGIMET；
- 时间：2016-01 至 2025-12；
- 120/120 个月有记录；
- 总记录数：15,029；
- Routine：14,518；
- AMD：434；
- COR：73；
- NIL：4；
- 可可靠解析：15,019。

异常处理：

- 4 条 NIL/无法识别头部不作为有效预测；
- 3 条缺少内部签发时间；
- 3 条 OGIMET 时间和内部签发时间相差数日；
- 时间缺失或不一致的报文不进入日级样本；
- 原始 HTML 和原始 CSV 永远保留，不原地修改。

本地 12:00 预测时采用 10 分钟传播缓冲：

```text
TAF 可用条件：
TAF issued_time + 10 分钟 <= 本地 12:00
```

即 ZBAA 只使用北京时间 11:50 前签发的报文。AMD/COR 只有在截止时间前
签发且有效期相关时才能覆盖旧报文，截止时间后的修订不可见。

TAF TX 必须先转换为机场本地时间，且 TX 发生日期必须等于预测目标自然
日。不能把次日 TX 强行映射为当日 TX。

部分最新 TAF 只给出次日 TX。此时使用截止时间前最后一份明确包含目标
日 TX 的报文作为因果回退，并保存报文年龄及是否回退的审计信息。ZBAA
该回退规则实现 100% 日覆盖。

## 7. METAR/SPECI 数据处理规则

- 历史源：IEM `CN__ASOS`；
- Routine 和 IEM Special 均保留；
- 原始报文不原地修改；
- SPECI 不删除、不单独作为标签；
- 每个小时状态只能读取该小时锚点及之前签发的报文；
- 非定时报文可更新最新天气状态；
- 温度趋势只允许向过去移动；
- 禁止通过完整小时聚合读取决策时刻之后的报文；
- 标签使用完整自然日全部有效温度报告计算，但标签列不能进入特征。

IEM Special 是 IEM 档案分类，不必然等于原始报文中的 `SPECI`。迁移时
应同时保留来源分类、原始报文和推断的非定时报告标志。

## 8. 无泄漏训练协议

禁止随机拆分小时或日期。推荐十年数据采用：

```text
滚动验证：
训练 年1-年5 -> 验证 年6
训练 年1-年6 -> 验证 年7
训练 年1-年7 -> 验证 年8
训练 年1-年8 -> 验证 年9

最终测试：
固定字段和超参数后，训练 年1-年9 -> 测试 年10
```

ZBAA 紧凑模型选择使用：

- 2021 验证：只用 2016-2020 训练；
- 2022 验证：只用 2016-2021 训练；
- 2023 验证：只用 2016-2022 训练；
- 2024 验证：只用 2016-2023 训练；
- 本轮紧凑/物理筛选未使用 2025 标签。

所有操作必须遵守：

1. 相关系数和特征排名只在对应训练期计算；
2. 缺失填充、标准化和模型拟合只使用训练期；
3. 预测时点以后发布的 TAF、AMD、COR、METAR、SPECI 不可见；
4. 当日最终最高温只能作为标签；
5. 字段数量、阈值和模型参数冻结后才能读取最终测试标签；
6. 一旦根据测试结果修改模型，该年份就不再是独立测试集。

## 9. 已完成实验的定位

| 实验 | 用途 | 结果 |
|---|---|---|
| TAF Direct | 气象业务基线 | ZBAA 2025 MAE 0.874°C |
| V3 LSTM + 分时 LightGBM | 纯 METAR 研究基线 | ZBAA 12:00 MAE 0.855°C |
| TAF + 143 字段融合 | ZBAA 最高精度研究模型 | ZBAA 2025 MAE 0.731°C |
| Core-8 | 最小可解释模型 | 2021-2024 滚动 MAE 0.818°C |
| Wind-11 | 默认迁移模型 | 2021-2024 滚动 MAE 0.820°C，尾部更稳 |

这些数字来自不同评估协议，不能只按数值直接排序。`0.731°C` 使用的是
复杂融合和一次 2025 最终测试；紧凑模型使用多年份滚动验证，其重点是
迁移稳定性和简单部署。

## 10. 当前文件和运行入口

数据与审计：

```text
data/stations/zbaa/raw/metar/ZBAA_METAR_SPECI_2016_2025.csv
data/stations/zbaa/raw/taf/ogimet_2016_2025/
data/stations/zbaa/processed/zbaa_hourly_training_2016_2025.csv
data/stations/zbaa/processed/zbaa_taf_12h_daily_2016_2025.csv
artifacts/stations/zbaa/reports/zbaa_taf_12h_daily_audit.json
```

主要模型：

```text
artifacts/stations/zbaa/checkpoints/zbaa_taf_physical_v1.txt
artifacts/stations/zbaa/checkpoints/zbaa_taf_compact_v1.txt
artifacts/stations/zbaa/checkpoints/zbaa_taf_fusion_12h_v1.txt
```

重新生成 TAF 日级数据：

```bash
cd ml
PYTHONPATH=src .venv/bin/python -m zbaa_tmax.prepare_taf \
  --input data/stations/zbaa/raw/taf/ogimet_2016_2025/ZBAA_TAF_2016-01_to_2025-12.csv \
  --output data/stations/zbaa/processed/zbaa_taf_12h_daily_2016_2025.csv \
  --audit artifacts/stations/zbaa/reports/zbaa_taf_12h_daily_audit.json \
  --start-date 2016-01-02 \
  --end-date 2025-12-31 \
  --decision-hour 12 \
  --availability-delay-minutes 10
```

运行紧凑和物理消融实验：

```bash
cd ml
.venv/bin/pip install -e ".[train,boost,dev]"

PYTHONPATH=src .venv/bin/python -m zbaa_tmax.train_compact \
  --config configs/zbaa.json

PYTHONPATH=src .venv/bin/python -m zbaa_tmax.train_physical \
  --config configs/zbaa.json
```

运行最高精度研究融合：

```bash
PYTHONPATH=src .venv/bin/python -m zbaa_tmax.train_taf_fusion \
  --config configs/zbaa.json
```

## 11. 迁移到其他机场

### 数据前提

- 至少 5 年、推荐 10 年连续 METAR/SPECI；
- 每天有足够温度报告计算可靠最高温；
- 有带签发时间和版本顺序的历史 TAF；
- TAF 必须提供 TX，或存在可替代的业务最高温预报；
- 能正确配置机场本地时区；
- 一个机场独立训练一个模型。

### 必须重新验证

- 本地 TAF 常规签发时刻；
- 12:00 是否是合理业务决策时点；
- TAF TX 是否经常属于目标自然日；
- AMD/COR 历史是否完整；
- METAR 定时报文分钟和 SPECI 频率；
- 风场是否降低该机场复杂天气尾部误差；
- 全年、月份、季节和天气分组的样本数与 MAE；
- 最后一年必须保持独立测试。

### 当前代码的迁移阻塞项

当前工程仍有 ZBAA 硬编码，不能只复制配置文件就认为迁移完成：

- `config.py` 当前限制 `station.icao == "ZBAA"`；
- `taf.py` 的 TAF 头部解析正则写死 `ZBAA`；
- 文件名和控制台入口包含 `zbaa`；
- ZBAA 的本地 12:00 和 TAF 签发规律未参数化为机场策略；
- OGIMET TAF 下载脚本虽支持 `--station`，后续解析仍需站点参数。

迁移前应先将代码重构为：

```text
AirportConfig
├── ICAO
├── timezone
├── decision local time
├── TAF availability delay
├── METAR scheduled minutes
├── train/validation/test years
└── station-specific paths
```

然后为每个新机场执行：

1. 下载并原样保存 METAR/SPECI 与 TAF；
2. 运行覆盖率、时间戳、缺报和修订审计；
3. 生成因果小时表和 TAF 日级表；
4. 先跑 TAF Direct；
5. 跑 Core-8；
6. 跑 Wind-11；
7. 用滚动验证决定 Core-8 或 Wind-11；
8. 冻结方案后只评估一次最终年份；
9. 保存模型、字段清单、数据哈希和审计报告。

## 12. 后续研究边界

优先事项：

1. 参数化机场、时区、决策时刻和 TAF 解析；
2. 建立通用机场训练命令；
3. 将 TAF `FM/BECMG/TEMPO/PROB` 严格映射到目标日剩余时段；
4. 在上海、成都等不同气候机场重复 Core-8/Wind-11 对比；
5. 观察沿海、盆地、季风和强对流机场是否需要重新加入湿度、气压或云量。

不要因为 ZBAA 的结论就永久删除所有非温度字段。当前结论是：

> 对 ZBAA 本地 12:00 的当日最高温任务，TAF TX、温度轨迹和风场已经
> 提供最稳定的可迁移信息。其他字段应在新机场通过同样的滚动消融重新
> 证明价值。
