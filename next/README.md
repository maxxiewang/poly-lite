# Poly Lite 网页与服务

## 页面和数据来源

| 页面或服务 | 当前实现 |
| --- | --- |
| 天气市场 | 桌面和手机默认先显示中国大陆 8 城，再显示扫尾策略的美洲 5 城，仅在展开其他城市时读取全城。回测网格从城市的「回测」入口打开。 |
| 温度曲线 | METAR 为机场报文，模型线为预报。Tomorrow.io 提供小时预报和约未来六小时的 15 分钟预报。小时归档保留历次成功抓取；原 5 分钟采集与回看工具已移除。 |
| 天气扫尾盘 | 页面读取当前数据库的 worker 状态和近期执行事件。曲线按机场与当地日期读取 METAR 归档。策略与诊断见[七城扫尾](weather-entry/README.md)。 |
| Hermes | `weather-mcp` 承载 `poly_weather` 与 `poly_nwp_watch`。独立的 `trading-mcp` 提供盘口、账户和经配置启用的交易工具。 |

## 开发与验证

使用 Node.js 24，在 `next/` 下运行：

```sh
npm ci
npm run dev
```

`npm run typecheck` 检查类型，`npm test` 运行测试，`npm run build` 构建生产网页。

## 绿联 NAS 部署

仓库根目录的 `compose.nas.yaml` 用同一个镜像运行 Next.js、和风归档、
Tomorrow.io 归档和只读 MCP。Docker 管理这些进程，归档时间仍由各 worker
按原规则计算。归档容器收到停止信号后会等本批已开始的请求结束。
天气入场、止损和体育 worker 暂由现有部署负责。
日常发布在绿联的 Docker 项目页面完成，无需 SSH。

### 首次配置

1. GitHub Actions 在 `main` 的应用代码有改动时运行离线检查，并发布
   AMD64 和 ARM64 镜像到 GHCR。也可以手动运行 `Publish NAS image`。
   在绿联 Docker 的镜像仓库设置里可以添加 `https://ghcr.io`。
   私有镜像使用 GitHub 用户名和具有 `read:packages` 权限的经典 PAT
   作为凭据。将 `compose.nas.yaml` 放进 NAS 的项目目录。Compose
   配置变更时在绿联项目里同步更新。
2. 用 SQLite 的 `.backup` 制作云端数据库的一致性快照，复制到 NAS
   数据目录并命名为 `poly_data.db`。同时复制 `output/weather/`。
   容器以 UID 1000 运行，确认它能读取文件并能写入这两个目录。
   将和风签名文件保存在数据目录中，并在天气环境文件里用容器路径引用，
   例如 `QWEATHER_PRIVATE_KEY_PATH=/data/qweather.pem`。
3. 将 Hermes、Mihomo 和本项目接到同一个用户自定义 Docker 网络。
   若 Hermes 或 Mihomo 由其他 Compose 项目维护，在各自的 Compose
   配置中保留这个网络连接，以便它们重建后仍能通信。
4. 在 NAS 的项目目录创建本地 `.env`，填入真实目录、网络名和令牌。

   ```dotenv
   POLYLITE_IMAGE=ghcr.io/maxxiewang/poly-lite:nas
   POLYLITE_DOCKER_NETWORK=替换为现有共享网络名
   POLYLITE_DATA_DIR=/实际路径/poly-lite/data
   POLYLITE_WEATHER_DIR=/实际路径/poly-lite/output/weather
   POLYLITE_WEATHER_ENV_FILE=./weather.env
   POLYLITE_ARCHIVE_REPLICAS=0
   WEATHER_MCP_TOKEN=替换为至少32字符的随机令牌
   # 默认只在 NAS 的回环接口发布网页。需要局域网访问时设置自己的 NAS IP。
   # POLYLITE_BIND_IP=192.168.1.10
   ```

   `weather.env` 放天气 API 配置。需要复用 Mihomo 时，配置指向容器
   可达地址的 `HTTP_PROXY` 和 `HTTPS_PROXY`，值采用 Mihomo 实际的
   HTTP 或 mixed 端口，例如 `http://mihomo:7890`。可用 `NO_PROXY`
   指定直连的主机。此配置覆盖这套天气服务的 Node HTTP 请求。先从
   NAS 容器验证 Gamma 和天气 API，实盘 WebSocket 留待交易迁移验证。
   运行配置、令牌和签名文件保存在 NAS 上。

### 首次启动与 Hermes 接入

先只启动面板和 MCP，保留云端归档，验证天气页面以及至少一个已注册城市
的回测 API。示例使用重庆的 `/api/weather-backtests/6`，还要在面板打开回测网格。
在绿联打开 **Docker → 项目 → 创建**，用 `compose.nas.yaml` 创建
`poly-lite`。选择配置文件和 `.env` 所在的项目路径，再点 **立即部署**。
如果创建向导无法读取同目录的 `.env`，可在项目的 Compose 编辑器中
把变量引用替换为实际值。两个归档服务的初始 `scale` 均为 0。

把以下配置合并到 Hermes 已有的 `mcp_servers`，令牌与 NAS 的
`WEATHER_MCP_TOKEN` 一致。如果 Hermes 全局配置了代理，让
`weather-mcp` 走容器内网直连。

```yaml
mcp_servers:
  poly_weather:
    url: http://weather-mcp:3100/mcp
    headers:
      Authorization: "Bearer 替换为NAS上的令牌"
  poly_nwp_watch:
    url: http://weather-mcp:3100/nwp/mcp
    headers:
      Authorization: "Bearer 替换为NAS上的令牌"
```

若 NAS 仅用于查看，小时归档只覆盖本机数据库已有的记录；云端后来新增的记录不会自动同步。可用青岛验证：调用 `poly_nwp_watch.get_nwp_city_history`，传 `{"cityId":49,"view":"recent"}`，核对抓取时间和次数。实时供应商状态与历史归档覆盖分别检查。

仅在计划把小时采集从云端迁到 NAS 时执行交接。
停掉云端两个归档 worker 后，用最终一致性快照迁移数据库。替换 NAS
数据库前先在项目页停止 NAS 上的服务。将 `POLYLITE_ARCHIVE_REPLICAS`
改为 1。如果用的是直接填写的 Compose 配置，将两个归档的 `scale`
都改为 1。重新部署后检查两家的日志和归档时段，确认切换时的覆盖情况。

### 日常整套更新

推送代码后，等 GitHub Actions 发布 `:nas` 镜像。打开绿联
**Docker → 项目 → poly-lite**，使用该项目的镜像更新提示，或者在项目
里重新部署。Compose 的 `pull_policy: always` 会在重新部署时检查并
拉取该标签的镜像。各服务使用同一镜像版本，数据库和归档继续使用 NAS 上的
挂载目录。项目页显示的按钮名称可能随 UGOS 版本变化。

需要回滚代码时，在项目配置把镜像改成此前发布的
`:sha-<完整提交ID>`，再重新部署。

### Hermes 交易 MCP

交易 MCP 在同一 Compose 项目中独立运行。Docker 托管内网 HTTP 入口，
Hermes 调用 `http://trading-mcp:3100/mcp`。该服务没有宿主机端口映射。

首次验收在 NAS 设 `POLYLITE_TRADING_REPLICAS=1`，为
`TRADING_MCP_TOKEN` 生成单独的随机令牌（至少 32 个字符），
并将 `POLYLITE_TRADING_PROXY` 指向现有的 Mihomo HTTP 代理。
`POLYLITE_TRADING_ENABLED` 默认是 `false`，HTTP 下单和撤单都会拒绝。
将以下条目合并到 Hermes 已有的 `mcp_servers`，令牌使用同一个值。
Hermes 若启用了全局代理，将 `trading-mcp` 加到现有 `NO_PROXY`。

```yaml
mcp_servers:
  poly_trading:
    url: http://trading-mcp:3100/mcp
    headers:
      Authorization: "Bearer 替换为交易 MCP 令牌"
```

先调用 `get_trading_capabilities` 确认返回 `disabled`，再从
`poly_weather.get_market_snapshot` 读取选定温度档位的
`yesTokenId` 或 `noTokenId`，用该 ID 调用 `get_clob_order_book`。
它使用公开 CLOB 接口，返回买一、卖一、各档份额、盘口时间、
最小订单量和价格步长。默认每侧返回最近 10 档，最多 50 档。
超过 15 秒标记为 `stale`，空侧返回 `null`，总档数单独返回。

钱包和 CLOB 凭据及现有单笔限额由 NAS 上单独的 `trading.env`
提供。实盘切换前核对持仓、挂单、交易账本和授权，再显式设置
`POLYLITE_TRADING_ENABLED=true`。SQLite 使用同一个持久化挂载。
