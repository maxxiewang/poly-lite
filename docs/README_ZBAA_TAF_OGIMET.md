# ZBAA 历史 TAF：OGIMET 十个月下载测试

- 机场：ZBAA（北京首都国际机场）
- 时间范围：2016-07-01 00:00 UTC 至 2017-05-01 00:00 UTC
- 数据类型：FT（OGIMET 页面中的 large TAF）
- 下载方式：每个自然月一次请求，相邻请求间隔 30 秒
- 下载结果：10/10 个请求均为 HTTP 200
- 合并记录数：1,242
- 首条记录：2016-07-01T03:30:00Z
- 末条记录：2017-04-30T21:20:00Z
- 完全重复记录：0
- 状态分布：例行 1,195；AMD 26；COR 19；NIL 2

## 每月记录数

| 月份 | 记录数 |
|---|---:|
| 2016-07 | 130 |
| 2016-08 | 125 |
| 2016-09 | 124 |
| 2016-10 | 127 |
| 2016-11 | 126 |
| 2016-12 | 125 |
| 2017-01 | 125 |
| 2017-02 | 113 |
| 2017-03 | 125 |
| 2017-04 | 122 |

## CSV 字段

- `station`：ICAO 机场代码
- `issued_utc`：OGIMET 给出的 FT 报文时间，转换为 ISO 8601 UTC
- `month`：下载月份
- `taf_status`：`ROUTINE`、`AMD`（修订）、`COR`（更正）或 `NIL`
- `taf_raw`：完整原始 TAF 报文，保留换行
- `source`：数据来源

## 文件

- `download_ogimet_taf.py`：可复用的按月下载与解析脚本
- `ZBAA_TAF_2016-07_to_2017-04.csv`：十个月合并数据
- `ZBAA_TAF_YYYY-MM.csv`：各月数据
- `ogimet_raw_html/`：OGIMET 原始响应，供追溯和重新解析

## 运行脚本

脚本只使用 Python 标准库，默认参数就是本次测试条件：ZBAA、从
2016-07 开始、连续 10 个月、请求间隔 30 秒。

```bash
python3 download_ogimet_taf.py
```

指定输出目录：

```bash
python3 download_ogimet_taf.py \
  --station ZBAA \
  --start 2016-07 \
  --months 10 \
  --interval 30 \
  --output-dir ./ogimet_taf
```

如需继续下载剩余月份，可以修改 `--start` 和 `--months`。建议保留至少
30 秒间隔，不要并发请求 OGIMET。

## 注意

OGIMET 是免费、带宽有限的服务，页面明确要求避免滥用，且声明数据不能用于关键任务。本测试保持了 30 秒请求间隔。数据用于研究或分析前，建议进一步进行缺报、修订报及报文时间一致性检查。
