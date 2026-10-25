# Tomorrow.io 5 分钟走势与历史回看

原有小时/15 分钟接口、主图、小时归档均不变。新增图位于原弹窗主图下方。

## 数据与回看口径

- `POST /api/weather-dashboard/nwp/fine?cityId=<id>&date=YYYY-MM-DD`：仅当地今天允许抓取；同城每 UTC 5 分钟槽最多一次。`GET` 仅读归档，历史回看绝不补抓未来数据。
- 请求 `/v4/timelines`，`fields=[temperature]`、`timesteps=[5m]`、摄氏度、`now` 至 `nowPlus6h`，禁止响应缓存。
- 文件保存在仓库 `output/weather/tomorrow-5m/<cityId>/<当地日期>/<UTC槽毫秒>.json`。可用 `TOMORROW_5M_ARCHIVE_DIR` 指定绝对目录。Web 与后台进程必须共用同一可写持久目录；不要放进临时部署目录。
- 保存请求参数、原始预报和 METAR 返回、UTC 开始/完成时间、解析点及失败状态，不保存 API Key。完成时间保守地作为数据可用时间，不是模型发布时间。
- 判断时刻按城市 IANA 时区解释；下拉框同时显示 UTC，区分夏令时重复小时。仅选择判断时刻前 10 分钟内的最后一次快照。没有快照或过旧时不还原判断。
- 参考最高只使用观测时刻及本归档首次收到时刻都不晚于判断时刻的当天报文；最近观测超过 60 分钟则参考不可用。后来的修订不覆盖首次收到的版本。
- 未来半小时预报网格不完整时不输出是否超过参考最高的判断。对应半小时后的点仅精确匹配，不插值。后续实测按报文点展示，不连接成连续实况，不声称代表报文间或市场结算最高温。
- 归档启用前的预报和接收历史不可恢复。启动后抓取的历史 METAR 只从本次抓取时刻起视为已知。失败数量、首次归档和缺失快照在页面明示。

## 后台归档（需要部署后单独启动）

在 `next/` 目录，使用项目 Node 24 环境及已有 Tomorrow.io 配置：

```sh
node --env-file=.env.production --import tsx scripts/tomorrow-five-minute-archive.ts
```

也可加 `--once` 执行一次当前槽，或 `--city=<城市ID>` 仅归档指定城市。默认仅处理评分 >=3 的城市，在各城当地 06:00–21:00 每 5 分钟归档一次，不依赖页面是否打开。

每个城市完整运行上述时段，最多约 180 次 Tomorrow.io 请求及 180 次 METAR 请求/日（不含失败换 Key 尝试）。启动前确认账号额度适合选定城市数。该功能没有修改或启动生产 PM2 配置，也没有修改生产环境变量。

不运行脚本时，实时图打开及每隔 5 分钟会尝试抓取；关闭页面期间不保证归档连续。已有槽失败后不在同槽重试，下一槽继续；进程中断遗留的锁仅影响对应槽，不阻止后续槽。页面更新按钮在同槽复用已归档结果。

## 离线验证

```sh
node --import tsx --test tests/tomorrow-fine-review.test.ts tests/tomorrow-fine-archive.test.ts tests/tomorrow-forecast.test.ts tests/tomorrow-archive.test.ts tests/tomorrow-key-failover.test.ts
node node_modules/typescript/bin/tsc --noEmit --incremental false
```

测试使用临时目录和模拟 fetch，不读取生产数据库、不发真实天气 API 请求。该功能是预报观察工具，不涉及城市市场回测或下单。

## 天气 MCP 只读接入

现有 `poly-weather` 服务新增 `get_five_minute_review`，通过本地 Next.js 的 GET 接口读取同一份归档，不触发抓取，也不修改原 1 小时/15 分钟工具。

- `{ "cityId": <城市ID> }`：查看今天当前可用快照及未来半小时对照。
- `{ "cityId": <城市ID>, "date": "2026-10-24", "checkpointLocal": "16:00" }`：按目标城市当地 16:00 回看对 16:30 的判断。
- 只指定历史 `date`：列出已有快照时间，便于选择判断时刻。
- `decisionAtUtc` 可替代 `checkpointLocal`，例如 `2026-10-25T02:00:00+02:00`；用于夏令时重复小时，两个参数不能同时提供。

城市 ID 先通过 `list_watch_candidates` 获取。输出包括选中快照及当地时间、当时已知参考最高、未来半小时预报峰值及其时刻、后续报文最高、精确+30分钟对照误差、5分钟预报点和后续报文点，以及缺失/过旧状态和抓取失败数量。`receivedReportsExceedReference=false` 仅表示已收到的报文未超过参考最高，不代表报文间绝对没有更高温度。

需要部署新版 Next.js 并重启天气 MCP 才能发现新增工具；归档仍需持续运行前述采集脚本。MCP 不会增加 Tomorrow.io 抓取频率。
