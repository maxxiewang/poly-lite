# Hermes 新预报观察 MCP

这个独立的 `poly_nwp_watch` MCP 只读取 Next.js 的 `/api/weather-dashboard/nwp/opinions`。它提供评分至少 3 分的城市概览（按2026-10-28配置为21城），以及单城两家服务的逐次抓取和逐小时档位。它不包含交易、下单、写入、通知或调度工具。旧 `poly_weather` 与 `poly_trading` 继续禁用。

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

`poly_nwp_watch` 应为 enabled，且只暴露 `get_nwp_watch_overview` 和 `get_nwp_city_history` 两个工具。原有交易与天气 MCP 保持 disabled。Gateway 重启会短暂中断 Telegram 会话，恢复后再发送验证消息。

## 发给 Hermes 的首次验证消息

> 请只用 `poly_nwp_watch` 的工具做一次只读核对，不建定时任务、不下单、不改配置。先调用 `get_nwp_watch_overview`，报告评分至少 3 分的城市数、各城当地日期，以及哪些城市数据不可读或两家预报缺档。再调用 `get_nwp_city_history` 查询青岛（cityId=49）：分别列出和风、Tomorrow.io 今天从早盘到现在每个小时档的预测最高温与峰值时刻，并检查所有逐次抓取中是否出现“峰值时刻短暂改变又恢复”的情况。区分抓取时间和模型发布时间，注明缺失和覆盖范围。最后告诉我这两次工具调用是否成功，不要推断交易信号。

Hermes 应能指出概览中的评分≥3城市（当前21城），以及青岛两家服务各自的小时档与逐次抓取。若 MCP 调用报错，应报告错误，不应说“没有变化”。此次验证通过后，再单独与 Hermes 商定监控频率、提醒条件和通知内容。
