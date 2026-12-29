# Hermes 新预报观察 MCP

`poly_nwp_watch` 通过 `weather-mcp` 容器的 HTTP 入口读取 Next.js 天气接口。它提供评分至少 3 分的城市当前预报峰值，以及中国大陆城市和扫尾城市的逐小时预报归档。Tomorrow.io 仅采集评分至少 3 分的城市。所有工具均为只读。

| 工具 | 数据范围 |
|---|---|
| `get_nwp_watch_overview` | 和风、Tomorrow.io 的全城归档概览与峰值变化。 |
| `get_nwp_city_history` | 指定城市及可选历史日期的和风、Tomorrow.io 逐次归档。 |
| `get_nwp_model_peaks` | 一次读取指定城市的 ECMWF、DWD、和风及 Tomorrow.io 小时预报峰值、UTC/当地抓取时间、新鲜度和各来源状态。参数示例：`{"cityId":49}`。 |

ECMWF、DWD 与 CARD 共用10分钟缓存。MCP 调用同一接口时附加 `providers=1`，由 Next.js 并发补充和风与 Tomorrow.io 小时预报，并各自保留10分钟缓存。供应商凭据由 `next-app` 读取。缺少配置时该来源返回 `unconfigured`，请求失败时返回 `failed`。

当前峰值覆盖当次抓取中城市当地自然日的有效预报点。抓取时间记录 Next.js 成功取数的时刻。和风与 Tomorrow.io 的历史快照通过独立归档工具查询。

## 部署和启用

在 Hermes 的 `config.yaml` 中用
[HTTP 示例](./hermes-nwp-watch-mcp.example.yaml)替换原 `poly_nwp_watch`
条目。地址为 `http://weather-mcp:3100/nwp/mcp`，与天气 MCP 使用同一个
`WEATHER_MCP_TOKEN`。保存后重新加载 MCP 或重启 Hermes。

在 `weather-mcp` 容器中可运行：

```bash
node --import tsx scripts/nwp-watch-mcp-check.ts
```

## 发给 Hermes 的首次验证消息

> 请调用 `poly_nwp_watch.get_nwp_model_peaks` 查询青岛（cityId=49），分别列出 ECMWF、DWD、和风及 Tomorrow.io 的状态、当前峰值和当地抓取时间。需要核对和风与 Tomorrow.io 的历史变化时，再调用 `get_nwp_city_history`。
