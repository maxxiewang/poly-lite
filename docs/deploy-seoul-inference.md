# 首尔生产服务器：推理环境初始化

目标环境为 Ubuntu/Debian、2核8GB，统一使用 `ubuntu` 作为应用用户。生产服务器只做实时推理，不训练模型，也不需要上传历史训练数据。

Python 使用项目独立的标准 `venv`，不使用 Conda。推理进程加载 CPU 版 PyTorch、LightGBM、NumPy 和 Pandas；虚拟环境本身不进入 Git，由部署脚本从锁定依赖重新创建。

## 1. 新服务器基础环境（已有服务时跳过）

从本机执行，把 `SERVER_IP` 替换为首尔服务器公网 IP：

```bash
scp ops/bootstrap-seoul-inference.sh root@SERVER_IP:/root/
ssh root@SERVER_IP 'bash /root/bootstrap-seoul-inference.sh'
```

该脚本安装 Node.js 24、Python venv、PM2、SQLite、编译工具和 LightGBM 所需的 OpenMP。Node.js 24 是当前官方 `@polymarket/client` 的最低运行时要求。

如果首尔服务器已经运行现有 Next.js、PM2 和 SQLite，不要执行本步骤，也不要重新安装 Node 依赖。

## 2. 获取代码和生产模型

`ml/artifacts/stations/<icao>/deployment/` 下的生产模型包随 Git 版本化。服务器正常 clone/pull 后即同时得到代码和已发布模型。ZBAA 当前模型包约17MB，内部单文件最大约3MB，普通 Git 仓库足够使用。

```bash
git clone YOUR_REPOSITORY_URL /var/www/next-app/poly-lite
```

历史 `ml/data/`、训练检查点及实验中间产物仍被忽略，不会上传到服务器。

## 3. 安装生产依赖

代码到位后在服务器执行：

```bash
cd /var/www/next-app/poly-lite
bash ops/install-seoul-runtime.sh
bash ops/check-seoul-runtime.sh
```

如果此前曾用root创建Python环境，使用一次性干净重建模式：

```bash
sudo bash ops/install-seoul-runtime.sh --clean
```

该选项只删除可重建的 `ml/.venv-production`、`ml/build`、`ml/dist` 和Python打包元数据，不会删除代码、生产模型、历史数据、SQLite或Next.js环境。新环境中的所有pip操作仍以ubuntu身份执行。

该安装不会运行 `npm ci`、不会重新编译 `better-sqlite3`、不会构建或重启现有 Next.js 网页服务。它只验证现有 Node 运行环境可用，然后增加 Python 推理 API 和 `weather-model-inference` PM2 Worker。

安装脚本本身通过 `sudo` 执行，以便写入systemd；但Python虚拟环境、推理进程、PM2 Worker和日志均归属于 `ubuntu`。正式部署脚本必须由ubuntu直接执行：

```bash
bash deploy.sh
```

不要使用 `sudo bash deploy.sh`。

安装脚本还会自动启用两项常驻服务：

- systemd：`poly-lite-weather-model-api.service`，监听 `127.0.0.1:8081`；
- PM2：`weather-model-inference`，读取新 METAR/SPECI/TAF、调用 Python 并落表。

`check-seoul-runtime.sh` 会依次检查 Python 依赖、模型注册表、HTTP 健康状态、systemd、PM2、SQLite 推理表和最新推理记录。第一次执行最多等待180秒，让 Worker 完成首次在线报文抓取和落表。

Python 环境位于 `ml/.venv-production`。PyTorch 固定为2.8.0官方CPU wheel，不安装CUDA；其余生产依赖记录在 `ml/requirements-production.txt`。

## 4. 安全边界

- Python 服务与 Next.js 位于同一服务器时，只监听 `127.0.0.1:8081`，不开放公网端口。
- Next.js Worker 通过 `http://127.0.0.1:8081` 调用。
- SQLite 文件、`.env.production` 和模型目录需要纳入服务器备份。
- 推理服务和 Worker 的 systemd/PM2 常驻配置在环境检查通过后再启用。
