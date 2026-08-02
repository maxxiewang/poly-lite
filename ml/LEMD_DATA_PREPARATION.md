# LEMD 数据下载准备

## 站点配置

- 机场：Adolfo Suárez Madrid–Barajas Airport；
- ICAO：`LEMD`；
- IEM 网络：`ES__ASOS`；
- 当地时区：`Europe/Madrid`；
- 坐标：40.46667, -3.55556；
- 计划 METAR 分钟：`:00`、`:30`；
- 下载年份：2016–2025；
- METAR/SPECI 来源：Iowa Environmental Mesonet；
- 历史 TAF 来源：OGIMET。

下载边界按马德里当地完整民用日计算，而不是简单按 UTC 年份计算。
因此当地 `2016-01-01 00:00` 对应 `2015-12-31T23:00:00Z`，当地
`2026-01-01 00:00` 对应 `2025-12-31T23:00:00Z`。清洗时会正确保留
欧洲夏令时产生的 23/25 小时当地日，同时底层序列继续使用连续 UTC
时间轴。

## 下载命令

从项目的 `ml` 目录执行：

```bash
cd /Users/maxxie/Documents/Projects/Python/poly-lite/poly_data/ml

.venv/bin/airport-download-station \
  --station LEMD \
  --start-year 2016 \
  --end-year 2025 \
  --taf-interval 10
```

脚本会依次下载 METAR/SPECI、固定其 SHA-256、生成原始数据审计，然后
按月下载 TAF。METAR 按时间块缓存，TAF 按月缓存；网络中断后直接重新
执行同一条命令即可续传，不要添加 `--force-taf`。

如需分别下载，可使用：

```bash
# 只下载 METAR/SPECI
.venv/bin/airport-download-station \
  --station LEMD --start-year 2016 --end-year 2025 \
  --skip-taf

# 在 METAR 完成后只下载/续传 TAF
.venv/bin/airport-download-station \
  --station LEMD --start-year 2016 --end-year 2025 \
  --skip-metar --taf-interval 10
```

## 预期目录

```text
data/stations/lemd/
├── raw/
│   ├── metar/LEMD_METAR_SPECI_2016_2025.csv
│   └── taf/ogimet_2016_2025/
│       └── LEMD_TAF_2016-01_to_2025-12.csv
└── processed/

artifacts/stations/lemd/
├── checkpoints/
└── reports/

configs/lemd.json
```

原始 CSV 与按块/月缓存都在 Git 忽略目录中，不会进入 `git status`。
下载完成后应先检查 IEM 审计和 OGIMET 月份审计，再开始小时化清洗；若
OGIMET 有月份缺档，应保留缺失状态，不允许从未来 TAF 回填。
