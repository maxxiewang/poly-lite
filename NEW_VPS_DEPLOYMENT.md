# Poly Lite 新 VPS 完整部署与迁移 SOP

适用场景：把当前生产环境迁移到新的 Ubuntu VPS（香港或其他地区），并通过 Cloudflare Tunnel + Zero Trust 对外提供访问。

本文以当前仓库为准。应用由以下部分组成：

- Next.js Web 服务（PM2：`next-app`，端口 `3000`；必须由防火墙禁止公网访问）；
- Node.js 后台 Worker（PM2，见 `next/ecosystem.config.js`）；
- Python 天气模型推理 API（systemd：`poly-lite-weather-model-api.service`，仅本机 `127.0.0.1:8081`）；
- SQLite 主数据库：仓库根目录 `poly_data.db`；
- Cloudflare Tunnel 与 Access 邮箱验证。

> **原则：先验证、后切流；切流时只允许一台服务器运行会写库或可能交易的 Worker。**

## 0. 迁移前检查清单

1. 新 VPS：Ubuntu 24.04 LTS、x86_64、至少 4 GB 内存（推荐 8 GB）、80 GB 以上磁盘、能出站访问 GitHub、npm、PyPI、Cloudflare 和业务 API。
2. 云安全组 / UFW：只开放 SSH 管理端口；不要公开 `3000`、`8081` 或 SQLite 文件。Cloudflare Tunnel 仅需服务器可**出站**连接。
3. 准备 GitHub 仓库的只读 Deploy Key；不要用个人账户的全局 SSH Key。
4. 迁移前确认新机有至少“数据库大小 + 临时备份空间 + Node/Python 依赖”的可用磁盘空间。生产库可能远大于本地开发库。
5. 不要把密码、私钥、Cloudflare Tunnel Token、API key 或 `.env.production` 内容粘贴到聊天、终端录屏或文档。

### 当前仓库的密钥注意事项

当前仓库中存在已跟踪的环境/密钥文件。新机 `git clone` 后会自动得到它们，**无需再用 SCP 覆盖 `.env.production`**。但这不代表安全：任何已提交或在聊天/截图中暴露过的密钥都应视为已泄露，按供应商后台逐项轮换，并在后续改造中将生产密钥移出 Git。

## 1. 初始化新 VPS

以下示例假设生产用户为 `ubuntu`、应用目录为 `/var/www/next-app/poly-lite`。先以有 sudo 权限的 `ubuntu` 登录。

```bash
sudo apt update
sudo apt install -y git openssh-client

hostnamectl
uname -m
free -h
df -h /
swapon --show
```

安装项目提供的标准运行时引导脚本。它会安装构建依赖、Python、SQLite、Node.js 24、PM2、`rsync`，创建日志目录并设置内核 swap 倾向：

```bash
# 仓库尚未克隆时，先完成第 2 节；克隆后再运行。
sudo bash ops/bootstrap-seoul-inference.sh
```

脚本名称保留了 `seoul`，但路径和功能不绑定地区，其他 VPS 也可使用。不要混用旧教程的 Node 20/22；当前脚本将 Node 24 作为规范版本，这是当前官方 `@polymarket/client` 的最低运行时要求。

### 防火墙

在确认云厂商控制台可救援登录、并确认真实 SSH 端口后，再启用 UFW。Cloudflare Tunnel 不需要开放 `80`、`443`、`3000` 或 `8081` 入站端口：

```bash
SSH_PORT=22  # 改成该 VPS 实际 SSH 端口
sudo apt install -y ufw
sudo ufw default deny incoming
sudo ufw default allow outgoing
sudo ufw allow "${SSH_PORT}/tcp"
sudo ufw enable
sudo ufw status verbose
```

当前 `next start` 配置未强制绑定 `127.0.0.1`，所以本规则不可省略；它保证即使 Node 监听所有网卡，也不能被公网直接探测。Python 推理 API 已明确绑定到 `127.0.0.1:8081`。

## 2. 配置 GitHub Deploy Key 并克隆代码

在新 VPS 生成一把专用、只读的部署密钥。生产自动部署需要无交互，因此这里使用空 passphrase；私钥只保留在该服务器上。

```bash
mkdir -p ~/.ssh
chmod 700 ~/.ssh

ssh-keygen -t ed25519 -N '' \
  -C 'poly-lite-new-vps-deploy' \
  -f ~/.ssh/poly_lite_github_deploy

cat ~/.ssh/poly_lite_github_deploy.pub
```

在 GitHub 仓库的 **Settings → Deploy keys → Add deploy key** 添加上述公钥：

- Title：如 `hongkong-production-2026`；
- 不勾选 **Allow write access**。

配置 GitHub SSH（GitHub SSH 443 可减少网络环境造成的 22 端口问题）：

```bash
cat >> ~/.ssh/config <<'EOF'
Host github.com
  HostName ssh.github.com
  User git
  Port 443
  IdentityFile ~/.ssh/poly_lite_github_deploy
  IdentitiesOnly yes
EOF
chmod 600 ~/.ssh/config

ssh -T git@github.com
```

认证成功后克隆：

```bash
sudo mkdir -p /var/www/next-app
sudo chown "$USER":"$USER" /var/www/next-app

git clone git@github.com:maxxiewang/poly-lite.git \
  /var/www/next-app/poly-lite

cd /var/www/next-app/poly-lite
git log -1 --oneline
```

## 3. 迁移 SQLite 数据库（不可直接复制正在写入的库）

SQLite 在 WAL 模式下可能把最新提交留在 `poly_data.db-wal`。因此不能在源机业务仍写库时直接复制 `poly_data.db`。

### 3.1 源生产机：停业务、生成一致性快照、自动恢复

在**源生产机**执行。下面仅停业务 PM2 进程，不停 `pm2-logrotate` 模块；请先根据源机的 `pm2 list` 核对进程名称。执行期间不要按 `Ctrl+C`。

```bash
set -euo pipefail

DB='/var/www/next-app/poly-lite/poly_data.db'
STAMP="$(date +%F-%H%M%S)"
BACKUP="/tmp/poly_data-migration-${STAMP}.db"
APPS=(
  next-app scheduler weather-shadow report-window-capture weather-com-forecast
  weather-model-inference model-agreement-trader amsc-strategy-signals
  metar-trader hko-temperature copy-trade tomorrow-outlook
)

cleanup() {
  pm2 restart "${APPS[@]}" 2>/dev/null || true
  pm2 save || true
}
trap cleanup EXIT

pm2 stop "${APPS[@]}" 2>/dev/null || true
sqlite3 "$DB" 'PRAGMA wal_checkpoint(TRUNCATE);'
rm -f "$BACKUP"
sqlite3 "$DB" ".backup '$BACKUP'"

test -s "$BACKUP"
sqlite3 "$BACKUP" 'PRAGMA integrity_check;'
ls -lh "$BACKUP"
sha256sum "$BACKUP"
```

预期：`integrity_check` 输出 `ok`，且备份文件大小接近生产库。`sqlite3 不存在的文件 "PRAGMA integrity_check"` 会创建一个空库并仍显示 `ok`，所以必须先 `test -s` / `ls -lh`。

脚本结束会自动恢复源机 PM2 业务；记录输出的 SHA256。若源机当前实际进程与数组不一致，先修改 `APPS` 后再执行。

### 3.2 新 VPS：拉取、改名、校验

使用新 VPS 从源机拉取快照。将占位符替换为源机连接信息；密码只在交互提示时输入，不要放进命令。

```bash
cd /var/www/next-app/poly-lite

scp -P <源机SSH端口> \
  <源机用户>@<源机地址>:/tmp/poly_data-migration-<时间戳>.db \
  ./poly_data.db.incoming

test -s poly_data.db.incoming
sha256sum poly_data.db.incoming
# 必须与源机备份时输出的 SHA256 完全相同。

mv -f poly_data.db.incoming poly_data.db
sqlite3 poly_data.db 'PRAGMA integrity_check;'
ls -lh poly_data.db
```

`scp` 不支持可靠续传；大数据库中断时改用 `rsync -ahP --partial --append-verify` 或 SFTP 的续传功能。传输和校验成功前，绝不启动新机 Worker。

## 4. 安装 Node/Python 依赖与本机服务

在新 VPS、`ubuntu` 用户下执行：

```bash
cd /var/www/next-app/poly-lite

# 先安装锁定的 Node 依赖；不要用 npm audit fix --force 改写依赖树。
cd next
npm ci
cd ..

# 设置 PM2 日志轮转；不要用 sudo 运行，以免 PM2 落在 root 用户下。
bash setup.sh

# 创建 Python 虚拟环境、安装 CPU 版 PyTorch/模型依赖，注册 systemd 推理 API。
sudo bash ops/install-seoul-runtime.sh
```

安装脚本会验证模型注册表、模型产物、`better-sqlite3` 和 Python 依赖；任一项缺失应修复后再继续，不能跳过。它会启动 `weather-model-inference` Worker；**在尚未最终切流时立刻停掉它**，防止新旧机器同时写库：

```bash
pm2 delete weather-model-inference || true
pm2 save

sudo systemctl status poly-lite-weather-model-api.service --no-pager
curl -fsS http://127.0.0.1:8081/healthz
```

## 5. 预切流验收：只启动 Web，不启动后台 Worker

此阶段可以确认 Web、模型 API、数据库和域名，但不能让新机与旧机同时执行后台任务。

```bash
cd /var/www/next-app/poly-lite/next
export NODE_OPTIONS='--max-old-space-size=768'
npm run build

cd ..
pm2 start ecosystem.config.js --only next-app --update-env
pm2 save

curl -I http://127.0.0.1:3000
pm2 list
```

不要在这一步运行 `bash deploy.sh`：它会启动 `ecosystem.config.js` 中的所有 Worker。`deploy.sh` 留到第 7 节、最终源机已停止后使用。

为 PM2 配置开机恢复（命令会输出一条 `sudo ...`，复制并执行它）：

```bash
pm2 startup systemd -u ubuntu --hp /home/ubuntu
pm2 save
```

## 6. Cloudflare Tunnel + Zero Trust（先测试域名）

### 6.1 创建 Tunnel

在 Cloudflare Zero Trust：

1. **网络 → 连接器 → 创建隧道**，选 **Cloudflared**（不要选 Mesh）。
2. 名称：如 `poly-lite-hk-2026`。
3. 操作系统选 Debian（Ubuntu 使用此项）。
4. 将界面生成的 `cloudflared service install <TOKEN>` 命令仅在新 VPS 执行。Token 是密钥，不要记录到本文档或聊天。
5. 检查连接器：

```bash
sudo systemctl status cloudflared --no-pager
sudo journalctl -u cloudflared -n 50 --no-pager
```

### 6.2 添加测试路由

在该 Tunnel 的 **路由 → 已发布应用程序** 添加：

```text
主机名：new-vps.polylite.xyz   # 自选未使用的测试子域名
服务类型：HTTP
服务 URL：http://127.0.0.1:3000
路径：留空
```

不要填 `HTTPS`，也不要用公网 IP；Tunnel 与 Next.js 都在同一服务器时使用 `127.0.0.1:3000`。

### 6.3 为测试域名添加 Access 邮箱验证

在 **访问控制 → 应用程序 → 新建应用程序 → 自托管和私有**：

1. 目标类型选择 **公共 DNS**，填写 `new-vps.polylite.xyz`。尽管源服务仅本机监听，浏览器访问的目标是公开 DNS 域名。
2. 新建策略：

```text
名称：Only Me
Action：Allow
Include：Emails → <你的完整邮箱地址>
```

3. 应用名称如 `poly-lite-new-vps`；会话时长建议 `7 days`（可按风险偏好设为 24 hours 或 1 month）。
4. 若尚未配置邮箱验证码，在 **设置 / Identity providers** 启用 **One-time PIN**。

不要使用 `Everyone`、`All valid emails`，或仅“Login method: One-time PIN”作为 Allow 规则，否则不受控的邮箱也可能访问。

若 Access 表单报错：

```text
use_clientless_isolation_app_launcher_url can only be enabled for apps with private destinations
```

取消本次表单，重新创建；选择 **公共 DNS**，不要进入“其他设置”或启用“允许无客户端访问 / Clientless Isolation”。该功能只适用于私有目标。

验证时使用无痕窗口：

```text
https://new-vps.polylite.xyz
```

应先出现 Cloudflare 邮箱验证码页。也可在任意不带 Cookie 的终端检查：

```bash
curl -sSI https://new-vps.polylite.xyz
```

通常应看到 Access 的重定向，而不是直接返回应用页面。

## 7. 最终切流

选择低交易/低写入时段。目标是最终数据库快照与运行 Worker 的唯一性。

1. 新 VPS 保持只运行 `next-app`（或可先停止它）；确认没有其他 PM2 Worker：

```bash
pm2 list
```

2. 在旧生产机停止全部业务 PM2 进程。
3. 按第 3 节再生成**最后一次**一致性 SQLite 快照，并传到新 VPS。
4. 在新 VPS 停止全部 PM2 进程，再替换数据库：

```bash
pm2 delete all || true
sudo systemctl stop poly-lite-weather-model-api.service

cd /var/www/next-app/poly-lite
mv -f poly_data.db poly_data.db.pre-cutover.$(date +%F-%H%M%S)
mv -f poly_data.db.incoming poly_data.db
test -s poly_data.db
sqlite3 poly_data.db 'PRAGMA integrity_check;'
```

5. 以 `ubuntu` 用户在新 VPS 运行正式部署：

```bash
cd /var/www/next-app/poly-lite
bash deploy.sh
```

它会拉取主分支、构建 Next.js、重启 Python API、执行健康检查，并启动 `ecosystem.config.js` 声明的全部当前 Worker。

6. 检查新机：

```bash
pm2 list
sudo systemctl status poly-lite-weather-model-api.service --no-pager
curl -fsS http://127.0.0.1:8081/healthz
curl -I http://127.0.0.1:3000
tail -n 100 /var/log/poly-lite/next-app-error.log
```

7. 在 Cloudflare Tunnel 中将正式域名（如 `app.polylite.xyz`）的 Published Application route 从旧 Tunnel 改为新 Tunnel，仍指向 `http://127.0.0.1:3000`。确认正式域名的 Access 应用也精确覆盖该主机名。
8. 无痕窗口验证正式域名：邮箱验证码、页面、关键查询、日志无异常。
9. 保留旧 VPS 的完整磁盘/数据库备份至少 7 天；确认稳定后才删除旧 Tunnel、停旧机或释放 IP。

## 8. 回滚

若切流后出现严重异常：

1. 立即停止新 VPS 的 PM2 Worker，避免两端同时写库；
2. 将 Cloudflare 正式域名路由切回旧 Tunnel；
3. 确认旧机数据库快照与服务状态，再恢复旧机 Worker；
4. 保留新机日志和失败时的数据库副本，仅在确认没有新写入价值后再处理。

不要把旧机和新机同时作为生产 Worker 运行，也不要在未确认数据库版本的情况下互相覆盖数据库。

## 9. 日常维护命令

```bash
# 正式更新（仅 ubuntu 用户）
cd /var/www/next-app/poly-lite
bash deploy.sh

# 查看状态与日志
pm2 list
pm2 logs next-app --lines 100
sudo systemctl status poly-lite-weather-model-api.service --no-pager
sudo journalctl -u poly-lite-weather-model-api.service -n 100 --no-pager

# 数据库只读健康检查（先确认文件存在且非空）
cd /var/www/next-app/poly-lite
test -s poly_data.db && sqlite3 poly_data.db 'PRAGMA integrity_check;'
```

`deploy.sh` 会拒绝覆盖服务器上未提交的代码改动，并且只允许以 `ubuntu` 用户执行；这是预期保护，不要用 `sudo bash deploy.sh` 绕过。
