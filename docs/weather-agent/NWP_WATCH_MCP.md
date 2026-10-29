# Hermes 新预报观察 MCP

这个独立的 `poly_nwp_watch` MCP 通过本机 HTTP GET 读取 Next.js 天气接口。它提供评分至少 3 分的城市概览（按2026-10-28配置为21城），以及和风、Tomorrow.io 的逐次抓取和逐小时档位；新增 ECMWF、DWD 当前模型摘要。它不包含交易、下单、写入、通知或调度工具。旧 `poly_weather` 与 `poly_trading` 继续禁用。

| 工具 | 数据范围 |
|---|---|
| `get_nwp_watch_overview` | 和风、Tomorrow.io 的全城归档概览与峰值变化。 |
| `get_nwp_city_history` | 指定城市及可选历史日期的和风、Tomorrow.io 逐次归档。 |
| `get_nwp_model_peaks` | 指定城市今天的 ECMWF、DWD 当前最高温、并列峰值时段、UTC/当地抓取时间、新鲜度与失败状态。参数示例：`{"cityId":49}`。 |

新工具与 CARD 共用 `/api/weather-dashboard/nwp/model-peaks?cityId=<id>` 及10分钟缓存，缓存缺失或过期时 Next.js 可能请求新预报。抓取时间不是模型发布时间；当前峰值只覆盖当次抓取起至当地21:00、下限06:00的有效小时点。ECMWF、DWD 暂无持久化逐次归档，不能用新工具回看历史日期、声称每小时已有记录或检测小时内短暂变化；结果明确返回 `historyAvailable: false`。

## 部署和启用

将本次代码部署到与 Next.js 相同的主机，确认 `next/scripts/nwp-watch-mcp.sh` 存在且服务器使用 Node 24。将 [`hermes-nwp-watch-mcp.example.yaml`](./hermes-nwp-watch-mcp.example.yaml) 中的 `poly_nwp_watch` 条目合并进 `~/.hermes/config.yaml` 的现有 `mcp_servers`，不要覆盖其余配置。若 Next.js 不在 3000 端口，只调整 `WEATHER_API_BASE_URL` 为本机 HTTP 地址。

检查配置后重启 Gateway，让新 MCP 生效：

```bash
cd /var/www/next-app/poly-lite/next
node --import tsx scripts/nwp-watch-mcp-check.ts
systemctl --user restart hermes-gateway.service
systemctl --user status hermes-gateway.service --no-pager
hermes mcp list
```

`poly_nwp_watch` 应为 enabled，且暴露上表三个只读工具。已有配置若设置了 `tools.include`，需将 `get_nwp_model_peaks` 加入允许列表（参见示例 YAML），然后重连 MCP 或重启 Gateway。原有交易与天气 MCP 保持 disabled。Gateway 重启会短暂中断 Telegram 会话，恢复后再发送验证消息。

## 发给 Hermes 的首次验证消息

> 请只用 `poly_nwp_watch` 的工具做一次只读核对，不建定时任务、不下单、不改配置。先调用 `get_nwp_watch_overview`，报告评分至少 3 分的城市数、各城当地日期，以及哪些城市数据不可读或两家预报缺档。再调用 `get_nwp_city_history` 查询青岛（cityId=49）：分别列出和风、Tomorrow.io 今天从早盘到现在每个小时档的预测最高温与峰值时刻，并检查逐次归档中是否出现峰值时间短暂变化后恢复。最后调用 `get_nwp_model_peaks`（cityId=49），列出ECMWF与DWD当前峰值、当地抓取时间和新鲜度，明确它们没有逐次历史；不要将失败当作没有变化。报告三个工具是否调用成功，不要推断交易信号。

Hermes 应能指出概览中的评分≥3城市（当前21城）、青岛和风与Tomorrow.io各自的归档，以及ECMWF与DWD当前摘要。若 MCP 调用报错，应报告错误，不应说“没有变化”。此次验证通过后，再单独与 Hermes 商定监控频率、提醒条件和通知内容。
