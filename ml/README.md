# ZBAA Daily Maximum Temperature

上海浦东 ZSPD 的数据迁移与下载命令见
[`ZSPD_DATA_PREPARATION.md`](ZSPD_DATA_PREPARATION.md)。
完整的独立融合训练结果见
[`ZSPD_FUSION_RESULTS.md`](ZSPD_FUSION_RESULTS.md)。
IEM 历史覆盖不足时使用 NOAA/NCEI ISD 的备用下载、审计与启用规范见
[`NCEI_ISD_FALLBACK.md`](NCEI_ISD_FALLBACK.md)。
济南ZSJN使用NCEI数据完成清洗、特殊时间切分和07–18时训练的结果见
[`ZSJN_FUSION_RESULTS.md`](ZSJN_FUSION_RESULTS.md)。
北京8–15点的逐时次对比见
[`ZBAA_DECISION_HOUR_COMPARISON.md`](ZBAA_DECISION_HOUR_COMPARISON.md)。
北京分时次、统一时次与季节方案的A–D实验见
[`ZBAA_UNIFIED_SEASON_EXPERIMENT.md`](ZBAA_UNIFIED_SEASON_EXPERIMENT.md)。
圣保罗瓜鲁柳斯 SBGR 的数据审计、8–15 点独立训练和结果解释见
[`SBGR_FUSION_RESULTS.md`](SBGR_FUSION_RESULTS.md)。
马德里 LEMD 的站点参数、完整下载命令和预期目录见
[`LEMD_DATA_PREPARATION.md`](LEMD_DATA_PREPARATION.md)。
LEMD 的数据审计、8–18点独立训练和融合结果见
[`LEMD_FUSION_RESULTS.md`](LEMD_FUSION_RESULTS.md)。

这是一个单机场机器学习工程骨架。第一阶段使用 ZBAA 过去 24 小时的
METAR/SPECI 序列，预测北京时间当日最高报告温度，并可增加未来 1-6
小时温度曲线作为辅助任务。

> 当前采用的跨站迁移方案是 **方案 A：分时次 TAF + METAR 复杂融合**。
> 模型选择、完整架构、实验结论和迁移检查清单见
> [MODEL_AND_MIGRATION.md](MODEL_AND_MIGRATION.md)。

## 一条命令下载完整机场档案

统一下载器会自动创建隔离目录和配置，然后下载 IEM Routine
METAR/SPECI 与 OGIMET TAF。当前内置 `ZBAA`、`ZSPD`、`SBGR` 和
`LEMD` 元数据。

```bash
airport-download-station \
  --station SBGR \
  --start-year 2016 \
  --end-year 2025 \
  --taf-interval 10
```

SBGR 数据写入 `data/stations/sbgr/`，审计与后续模型产物写入
`artifacts/stations/sbgr/`，自动配置写入 `configs/sbgr.json`。METAR按块、
TAF按月保留缓存，因此下载中断后执行同一命令即可续传。

- `--init-only`：只创建目录和配置；
- `--skip-metar`：只下载 TAF；
- `--skip-taf`：只下载 METAR/SPECI；
- `--force-taf`：明确需要时覆盖已缓存的 OGIMET HTML。

## 批量下载机场

对多个机场建议将 METAR 和 TAF 分成两个阶段，均按机场串行执行。批量
下载器遇到单站失败时会继续下一个机场；再次运行相同命令会复用 METAR
分块和 TAF 月度缓存。

```bash
# 第一阶段：METAR/SPECI
airport-download-batch --phase metar --start-year 2016 --end-year 2025

# 第二阶段：OGIMET TAF；不要并行启动多个进程
airport-download-batch \
  --phase taf \
  --start-year 2016 \
  --end-year 2025 \
  --taf-interval 10
```

默认机场集合为 `RKSI RKPK ZSQD ZGGG ZHHH ZUUU ZUCK ZGSZ RPLL UUWW
LLBG FACT LEMD SAEZ SBGR MMMX`。日志写入 `artifacts/download_logs/`。
LEMD 和 SBGR 已存在的月份会直接使用缓存。

> ZSQD 的 ICAO 代码跨越了青岛机场迁场阶段。下载和审计可以统一完成，
> 但训练前必须按 2021 年迁场时间检查温度分布漂移，不能直接假定十年数据
> 来自完全相同的观测环境。

## 当前范围

- 机场：北京首都国际机场（ZBAA）
- 原始数据周期：2016-01-01 至 2026-01-01，共 10 个完整年份
- 主数据源：Iowa Environmental Mesonet（IEM）`CN__ASOS`
- 原始格式：CSV，一行一份 IEM Routine 或 IEM Special 分类报文
- 模型输入：预测时刻之前 24 个固定小时
- 主要目标：北京时间当日最高报告温度
- 辅助目标：未来 1-6 小时温度

目前已经包含原始数据审计、小时化清洗、多任务 LSTM 训练、时间切分、
TAF 历史清洗、紧凑残差模型、基线比较和训练审计报告。

## 为什么首选 IEM

IEM 的历史 ASOS/METAR 接口：

- 有经过解析的温度、露点、风、能见度、气压和云层字段；
- 保留原始 `metar` 报文；
- 支持分别请求 Routine（`report_type=3`）和 Specials
  （`report_type=4`）；
- ZBAA 已验证为 `CN__ASOS` 网络中的站点；
- 单站请求支持远超本项目所需的 10 station-years。

IEM 明确说明该档案只做有限质量控制。因此，原始 CSV 不直接作为训练
表；后续必须执行去重、修订报文处理、单位转换、缺失检查和小时化。
NOAA NCEI Global Hourly/ISD 默认用于覆盖率和温度值交叉核验；当 IEM
出现结构性历史缺失且 NCEI `REM` 保留原始 METAR/SPECI 时，可通过
`airport-download-ncei` 作为经过审计的备用主源。具体门禁和命令见
[`NCEI_ISD_FALLBACK.md`](NCEI_ISD_FALLBACK.md)。

## 目录

```text
ml/
├── MODEL_AND_MIGRATION.md     # 最终模型选择、架构和跨站迁移规范
├── configs/
│   └── zbaa.json              # 机场、日期范围和任务配置
├── data/
│   ├── raw/                   # 下载后不可修改的原始 CSV
│   ├── interim/               # 去重、解析后的逐报文数据
│   └── processed/             # 小时序列和训练样本
├── artifacts/
│   ├── checkpoints/           # 模型权重
│   └── reports/               # 指标、数据质量报告
├── src/zbaa_tmax/
│   ├── config.py              # 配置读取与校验
│   ├── download_iem.py        # IEM Routine/Special 下载器
│   ├── download_ncei.py       # NCEI ISD 备用下载、转换与来源审计
│   ├── audit.py               # 原始数据完整性审计
│   ├── prepare.py             # 小时化、特征与标签生成
│   ├── taf.py                 # TAF 解析与决策时点版本选择
│   ├── prepare_taf.py         # 日级因果 TAF 特征
│   ├── dataset.py             # 无泄漏切分、预处理与序列数据集
│   ├── model.py               # 多任务 PyTorch LSTM
│   ├── train.py               # 早期多任务 LSTM
│   ├── train_taf_fusion.py    # ZBAA 最高精度研究融合
│   ├── train_compact.py       # 8/12/16/20 字段滚动筛选
│   └── train_physical.py      # Wind-11 与物理字段消融
└── tests/
```

## 安装

```bash
cd ml
.venv/bin/python -m pip install --upgrade pip setuptools
.venv/bin/pip install -e ".[dev]"
```

下载器只使用 Python 标准库，因此这里不会提前安装体积较大的 PyTorch。
开始实现和训练模型时再安装训练依赖：

```bash
.venv/bin/pip install -e ".[train,dev]"
```

下载与数据处理骨架兼容现有 Python 3.9 环境；正式训练更推荐 Python
3.11，但不要求现在重建 Conda 或虚拟环境。可以用下面的命令确认当前
解释器：

```bash
.venv/bin/python --version
```

## 下载 10 年 ZBAA 原始数据

```bash
cd ml
.venv/bin/zbaa-download --config configs/zbaa.json
```

默认输出：

```text
data/stations/zbaa/raw/metar/ZBAA_METAR_SPECI_2016_2025.csv
```

下载器默认按三个月分别请求 Routine 和 Specials，遵守 IEM 的请求节流
要求，然后添加明确的 `iem_report_type` 字段、去除完全重复报文并按
UTC 排序。每个成功数据块都会立即缓存在 `data/raw/` 下的隐藏 parts
目录；网络中断后重新运行同一命令，会跳过已经完成的块。

只验证一个短时间段时可以覆盖配置日期：

```bash
.venv/bin/zbaa-download \
  --config configs/zbaa.json \
  --start 2025-01-01T00:00:00Z \
  --end 2025-02-01T00:00:00Z \
  --output data/stations/zbaa/raw/metar/zbaa_sample.csv
```

日期范围采用左闭右开区间，即包含 `start`，不包含 `end`。

## 数据边界

- `data/raw/` 中的 CSV 是来源档案，不做原地修改。
- 所有时间以 UTC 保存，业务日使用 `Asia/Shanghai` 计算。
- 输入特征只能使用预测时刻已经发布的报文。
- SPECI 不删除；小时化时作为最新状态并生成事件特征。
- 最终标签暂定为“当日所有有效 METAR/SPECI 中的最高报告温度”。
- 训练、验证和测试必须按完整日期或年份切分，不能随机拆分小时窗口。

### IEM Special 不直接等于 SPECI

IEM 的 `report_type=4` 是其档案内部的 Specials 分类，不保证原始报文
一定带有 `SPECI` 关键字。ZBAA 通常在每小时 `:00` 和 `:30` 都有定时
报文，而 IEM 的“Routine / Once Hourly”分类可能只覆盖其中一部分。
因此不能把全部 `iem_special` 行直接视为真正的 SPECI。

后续处理采用以下规则：

1. 永久保留 IEM 原始分类和原始 `metar` 文本；
2. `:00`、`:30` 先视为 ZBAA 定时报文候选；
3. 非定时时刻报文视为 SPECI 候选；
4. 原始文本明确包含 `SPECI` 时才建立强 SPECI 标记；
5. 最终在数据质量报告中分别统计来源分类和推断分类。

## 训练

先用 smoke 模式验证环境和完整流程。它只抽样训练数据并运行两轮，
输出文件名带 `_smoke`，不能作为正式精度结论：

```bash
cd ml
.venv/bin/zbaa-train --config configs/zbaa.json --smoke
```

正式训练：

```bash
.venv/bin/zbaa-train --config configs/zbaa.json
```

默认按北京时间日期切分：2016-01-02 至 2023-12-31 训练，2024 年验证，
2025 年测试。缺失值填充和标准化参数只在训练集拟合；验证集只用于早停，
测试集只在最佳权重选定后评估。输入窗口止于预测小时，标签字段和未来
1-6 小时温度不会进入模型特征。

最高温升幅采用 hurdle 门控：模型分别预测“之后是否还会创新高”和
“若创新高会再升多少”。硬门控阈值只根据 2024 年验证集选择，然后
原样应用到 2025 年测试集。报告还会重点列出 00、06、08、10、12、
14 时的模型、气候基线和持久性基线，避免全天混合 MAE 被傍晚时次主导。

V3 另外编码预测时刻过去 24 小时的因果上下文，包括温度变化与区间、
当日截至当前的最低温、露点/气压/云量变化、近期降水/雷暴/雾霾小时数
和报文新鲜度。这些摘要只在预测时刻加入一次，不会通过序列节点读取
24 小时窗口之前的数据。

可选的异构集成使用24个按本地发布时间训练的 LightGBM，并与V3 LSTM
融合。树模型比较剩余升幅/直接最高温和 L1/Huber/L2 目标，模型变体及
融合权重只由2024验证集选择：

```bash
.venv/bin/pip install -e ".[train,boost,dev]"
.venv/bin/zbaa-train-boost --config configs/zbaa.json
```

该集成在2025测试集的总体 MAE 为约 `0.954°C`。它保留雨天样本并将
降水过程作为特征；删除全天雨天只能把V3降至约 `0.933°C`，同时损失
约24%的测试日期，因此不作为正式方案。

12时业务诊断和专用 CatBoost 实验：

```bash
.venv/bin/pip install -e ".[train,boost,catboost,dev]"
.venv/bin/zbaa-diagnose-12h --config configs/zbaa.json
.venv/bin/zbaa-train-catboost-12h --config configs/zbaa.json
```

当前 LightGBM+LSTM 在12时的测试 MAE 为 `0.855°C`；专用
CatBoost+LSTM 为 `0.857°C`，没有形成有效提升。诊断报告分别统计
预测前24小时无雨、最高温首次出现前无雨、全天无雨，以及月份和季度。

主要输出位于：

```text
artifacts/stations/zbaa/checkpoints/zbaa_multitask_lstm_v3.pt
artifacts/stations/zbaa/checkpoints/zbaa_preprocessor_v3.json
artifacts/stations/zbaa/reports/zbaa_training_report_v3.json
artifacts/stations/zbaa/reports/zbaa_test_predictions_v3.csv
```
