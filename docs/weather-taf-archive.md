# TAF 后台采集与页面只读

TAF 卡片摘要及 `/api/weather-dashboard/taf?cityId=…` 只读取 SQLite 中的
`weather_taf_snapshots`。进入页面、打开原报文抽屉、点击刷新都不会请求 AviationWeather TAF。
数据库文件或表尚未创建时返回“等待后台采集”，不在请求路径建表或补抓数据。
METAR、NWS 和盘口仍使用原有请求流程；该改动不表示已定位或修复所有 METAR 获取失败。

## 后台行为

- 全部 `weatherCities` 的机场均参加采集，包含未评分城市。
- 独立进程启动时采集一轮，此后每小时 UTC 整点运行。
- 每批 5 个机场、请求串行，成功批次之间等待 5 秒；失败批次后等待 30 秒。
- 每次请求超时 8 秒，同一小时不立即重试失败机场，下小时继续。
- `weather_taf_refresh_claims` 保存每机场最近小时的任务状态，避免重启或多进程重复请求；
  超过 10 分钟的未完成任务可重新领取。
- 成功空响应（包括 HTTP 204）存为“暂无报文”。请求失败不清空上次成功数据，
  卡片和抽屉标注旧缓存／更新失败；超过两小时未成功更新也标注旧缓存。
- 报文有效期仍独立校验，过期预报不显示为当前有效最高温。
- 仅保存最新一次成功响应及最近尝试状态，不属于完整历史 TAF 归档。

## 部署

沿用 `next/database/db.ts` 的数据库路径规则：`DB_PATH`，否则为 `next` 目录上一级的
`poly_data.db`。网页进程与采集进程必须指向同一个数据库文件。
只有后台进程负责创建 TAF 表和更新数据。

`next/ecosystem.config.js` 已加入独立 `taf-archive` 进程。部署新代码后，在 `next` 目录仅启动该进程：

```sh
pm2 start ecosystem.config.js --only taf-archive
```

已有该进程时使用 `pm2 restart taf-archive --update-env`；网页代码也需要按现有部署流程发布。
不要为了启动 TAF 重启配置中所有进程。

手工研究或离线环境可运行 `npm run taf:archive -- --once`。持续运行使用
`npm run taf:archive`；需要显式加载环境文件时沿用 PM2 中的 Node 命令。
验证请将 `DB_PATH` 指向一次性测试数据库，禁止拿生产数据库做测试。
