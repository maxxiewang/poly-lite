# NOAA/NCEI ISD 历史 METAR 备用数据源

## 使用目的

机场默认优先使用 IEM Routine/Special 历史档案。若原始审计发现多年连续
整点覆盖严重不足，不能通过插值伪造过去 24 小时序列，应改用本备用流程
检查 NOAA/NCEI Global Hourly（Integrated Surface Database，ISD）。

NCEI ISD 汇集全球逐小时和天气报文观测。部分机场的年度 CSV 在 `REM`
字段保留原始 `METAR`/`SPECI` 文本，因此可以转换成现有工程使用的温度、
露点、风、能见度、气压、云量和天气现象字段。NCEI 仍可能存在月份级断档，
所以它是备用档案而不是“必然完整”的真值源。

官方说明：

- Global Hourly/ISD：<https://www.ncei.noaa.gov/products/land-based-station/integrated-surface-database>
- ISD 站点目录：<https://www.ncei.noaa.gov/pub/data/noaa/isd-history.csv>
- 年度 CSV：`https://www.ncei.noaa.gov/data/global-hourly/access/{YEAR}/{USAF}{WBAN}.csv`

## 何时启用

只有满足以下任一情况才检查 NCEI：

1. IEM 原始审计的整点覆盖率明显不足；
2. 连续缺口导致大量 24 小时输入窗口不可构造；
3. IEM 只有零散 Special/SPECI，而缺少 Routine METAR；
4. 需要使用独立来源交叉验证某一时段的温度或原始报文。

不要因为少量单点缺报就替换整个来源。正常的单小时缺报由小时化阶段使用
最近有效报文和报文年龄特征处理；连续数日或数月的缺口必须排除，不能插值。

## 下载器

安装或刷新本地可编辑包后，会提供 `airport-download-ncei`：

```bash
cd /Users/maxxie/Documents/Projects/Python/poly-lite/poly_data/ml
.venv/bin/pip install -e ".[dev]"

.venv/bin/airport-download-ncei \
  --config configs/zsjn.json \
  --start-year 2016 \
  --end-year 2025
```

下载器默认根据配置中的 ICAO 代码查询 NCEI 站点目录。若自动匹配需要人工
覆盖，可以显式传入 11 位 `USAF+WBAN`：

```bash
.venv/bin/airport-download-ncei \
  --config configs/zsjn.json \
  --start-year 2016 \
  --end-year 2025 \
  --isd-station 57993199999
```

下载可中断续传：已存在的站点目录与年度原文件会直接复用。只有确定缓存
损坏或上游已修订时才使用 `--force`。

## 文件边界

以 ZSJN 2016–2025 为例：

```text
data/stations/zsjn/raw/metar/ncei_isd_2016_2025/
├── isd-history.csv
├── annual/
│   ├── 57993199999_2016.csv
│   ├── ...
│   └── 57993199999_2025.csv
└── ZSJN_METAR_SPECI_NCEI_2016_2025.csv

artifacts/stations/zsjn/reports/
├── zsjn_ncei_isd_2016_2025_download_audit.json
└── zsjn_ncei_isd_2016_2025_download_audit.md
```

- `annual/` 中的 NCEI 年度 CSV 原封不动保留，用 SHA-256 追溯；
- 标准化 CSV 是派生文件，与现有训练管线字段兼容；
- `source=ncei_isd` 明确标识来源；
- `iem_report_type` 名称是历史兼容字段。其值依据原始 `METAR/SPECI` 和
  NCEI `FM-15/FM-16` 分类生成，不表示数据来自 IEM；
- 无法从 `REM` 提取原始 METAR/SPECI 的 NCEI 行不会进入训练 CSV，数量
  会记录在下载审计中。

## 审计与启用

首次下载不会修改机场配置，也不会覆盖 IEM 文件。先阅读下载审计中的逐年、
逐月数量，再决定是否启用：

```bash
.venv/bin/airport-download-ncei \
  --config configs/zsjn.json \
  --start-year 2016 \
  --end-year 2025 \
  --activate
```

`--activate` 会复用已缓存的年度文件，并原子更新对应机场配置：

- `data.source` 改成 `ncei_isd`；
- `data.raw_csv` 指向标准化 NCEI CSV；
- 写入新的 `raw_sha256`；
- 将通用原始数据审计输出切换到 NCEI 专用文件名。

然后运行现有严格审计：

```bash
.venv/bin/airport-audit --config configs/zsjn.json
```

配置切换到 `ncei_isd` 后，通用 `airport-download-station` 不会允许 IEM
下载器覆盖该 NCEI 文件。后续只补 TAF 时应显式使用 `--skip-metar`。

严格审计失败不是要求放宽门禁。应根据缺口重新规定训练、验证、测试日期，
或者放弃该机场。尤其禁止：

- 用未来报文回填过去小时；
- 跨日、跨月线性插值长缺口；
- 将邻近气象站温度冒充机场标签；
- 因测试集缺报而回头选择“表现更好”的月份；
- 合并 IEM/NCEI 重复报文后不做时间与原文去重。

## ZSJN 已验证结论（2026-08-08）

NCEI 站点目录将 `ZSJN` 映射为 `579931-99999`（YAOQIANG）。抽查结果：

| 年份 | NCEI 行数 | 判断 |
|---|---:|---|
| 2016 | 283 | 不可用于全年序列 |
| 2017 | 282 | 不可用于全年序列 |
| 2018 | 2,509 | 主要从10月开始 |
| 2019 | 8,879 | 连续性较好 |
| 2020 | 8,894 | 连续性较好 |
| 2021 | 8,878 | 连续性较好 |
| 2022 | 8,835 | 连续性较好 |
| 2023 | 8,515 | 基本可用 |
| 2024 | 4,674 | 4–8月严重断档 |
| 2025 | 5,728 | 1月至8月24日基本连续 |

因此 ZSJN 不能沿用其他机场的“2016–2023训练、2024验证、2025测试”而不
加说明。建议候选设计为：2019–2023训练；2024仅使用预先固定的有效月份
验证；2025已有完整区间作为冻结测试。正式训练前还要同时检查对应日期的
TAF 覆盖，并把最终日期边界写入实验报告。
