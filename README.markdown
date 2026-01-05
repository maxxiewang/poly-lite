根目录下的 setup.sh 和 init_log_dir.sh 是用来初始化服务器的脚本。

这是一份为你量身定制的**《单兵隐形交易堡垒搭建全记录 (SOP)》**。

这份文档总结了从购买服务器到打通隐形交易通道的全过程。你可以把它保存下来，作为未来维护或新开机器的标准操作手册。

第一阶段：基础设施与系统初始化
目标：获得一台干净、操作系统正确、且只有你自己能连上的服务器。

购买服务器

选购：丽萨主机 (LisaHost) 香港 ISP 精品线路（CMI/CN2）。

系统选择：Ubuntu 22.04 (最初讨论过 CentOS 7.6，但因内核太老不支持 Node 21+ 而否决)。

关键信息：

IP: 154.64.246.222

SSH 端口: 23119 (商家修改过的安全端口)

默认密码: 9tGWmh5m20 (已修改)

云端第一道防线 (安全组/Security Group)

操作：在云服务商后台配置“安全组”。

策略：默认拒绝所有，仅放行“白名单”。

保留规则：

✅ 入方向 TCP 23119 (你的 SSH 管理钥匙)

✅ 入方向 TCP 443 (给 VPN 伪装流量用)

✅ 入方向 ICMP (允许 Ping 测速)

✅ 出方向 ALL (允许服务器上网)

清除：删除了所有 ALL 1-65535、SSH 22、RDP 3389 等危险或无用的默认规则。

系统初始化与排错

故障解决：初始连接遇到 End of file 错误，通过VNC 控制台重装系统解决。

关键选择：系统更新询问 sshd_config 时，选择了 Keep the local version (保留本地版本)，确保端口维持在 23119，防止被锁在门外。

第二阶段：服务器内部安全加固
目标：在服务器内部建立第二道防线，防止误操作暴露敏感端口（如 Next.js 的 3000）。

配置 UFW 防火墙

安装：apt install ufw -y

规则设置：

Bash

ufw default deny incoming  # 关死大门
ufw allow 23119/tcp        # 开 SSH 窗户 (救命用)
ufw allow 443/tcp          # 开 VPN 窗户 (业务用)
启用：ufw enable

效果

目前只有 23119 和 443 两个端口对外开放。

未来的 2053 (面板) 和 3000 (交易程序) 全部被防火墙拦截，外网无法探测。

第三阶段：搭建隐形 VPN 通道
目标：不暴露面板端口，建立一条加密隧道，让你像在局域网一样访问服务器。

安装 3X-UI 面板

命令：使用一键脚本安装。

端口设置：将面板端口设为 2053。

现状：因为防火墙没放行 2053，所以直接访问 IP 打不开面板（这是预期的安全效果）。

SSH 隧道“打洞” (Port Forwarding)

原理：利用 SSH (23119) 建立加密管道，将服务器的 2053 映射到本地。

操作：在 Termius 中配置 Port Forwarding (Local 2053 -> Remote 127.0.0.1:2053)。

结果：通过浏览器访问 http://localhost:2053 成功进入后台。

配置 VPN 节点 (VLESS + Reality)

协议：VLESS

端口：443 (对应防火墙放行的端口)

安全：Reality (伪装成 www.yahoo.com，无证书，最抗封)

连接：通过 Shadowrocket 扫码连接。

验证：手机连上 VPN 后，成功访问 YouTube，且能直接访问服务器内网 IP。

这是一份完整的**全链路部署复盘总结**。从这台全新的香港 VPS 服务器起步，到最终成功上线并加上企业级防护，我们经历了一场精彩的“过关斩将”。

建议你保存这份文档，未来如果有新项目或者需要迁移，它就是你的最佳实战手册。

-----

# 🚀 香港 VPS Next.js 全栈部署完全指南 (Gitee -\> GitHub -\> Cloudflare)

## 📂 项目架构概览

  * **服务器环境**: Ubuntu/Debian (香港节点)
  * **项目路径**: `/var/www/next-app/poly-lite`
  * **代码位置**: 子目录 `next/`
  * **数据库**: SQLite (`poly_data.db`)，位于代码上层目录
  * **对外端口**: Cloudflare Tunnel (无需公网 IP 开端口)
  * **安全防护**: Cloudflare Access (Zero Trust 邮箱验证)

-----

## 第一阶段：基础设施与代码迁移

1.  **代码仓库迁移**

      * 操作：将代码从 Gitee 迁移至 GitHub 私有仓库。
      * 目的：利用香港服务器对 GitHub 的极速连接，避免 Gitee 的带宽限制。

2.  **服务器环境准备**

      * **安装 Node.js & npm**: 确保版本支持 Next.js 14+。
      * **安装 PM2**: `npm install pm2 -g`，并设置开机自启 (`pm2 startup` -\> 执行生成的命令)。
      * **配置 GitHub 访问**:
          * 服务器生成 SSH Key (`ssh-keygen -t ed25519`).
          * 公钥添加到 GitHub 仓库的 **Deploy keys**。
          * 测试连接：`ssh -T git@github.com`。

3.  **拉取代码**

      * 目录：`/var/www/next-app`
      * 操作：`git clone git@github.com:用户名/仓库名.git poly-lite`

-----

## 第二阶段：数据与配置 (最关键的细节)

这里是我们处理“水土不服”的关键步骤。

1.  **数据库手动上传 (SFTP)**

      * **操作**: 使用 Termius SFTP 将本地的 `.db` 文件上传。
      * **最终位置**: `/var/www/next-app/poly-lite/poly_data.db`。
      * **权限**: 赋予读写权限 `chmod 666 poly_data.db`。

2.  **环境变量配置**

      * **位置**: `/var/www/next-app/poly-lite/next/.env.production`
      * **内容**:
        ```env
        # 指向上一级目录的数据库
        DB_PATH="/var/www/next-app/poly-lite/poly_data.db"
        NEXT_PUBLIC_API_URL="https://app.polylite.xyz"
        ```

-----

## 第三阶段：构建与进程守护 (解决启动死循环)

这一步解决了 PM2 找不到构建文件 (`.next`) 的问题。

1.  **安装依赖与构建**

    ```bash
    cd /var/www/next-app/poly-lite/next
    npm install
    npm run build  # 必须看到 "Build Completed"
    ```

2.  **创建自动化部署脚本 (`/root/deploy.sh`)**

      * 这个脚本用于未来一键更新代码并重启。
      * **核心逻辑**:
        ```bash
        APP_DIR="/var/www/next-app/poly-lite/next"
        cd $APP_DIR
        npm install && npm run build
        # 智能重载
        pm2 reload next-app --update-env || pm2 start npm --name "next-app" -- start
        ```

3.  **PM2 最终修正启动 (核弹级修复)**

      * 为了防止 PM2 路径错乱，我们使用了绝对路径启动：

    <!-- end list -->

    ```bash
    pm2 delete next-app
    # 强制指定当前工作目录 (CWD)
    pm2 start npm --name "next-app" --cwd /var/www/next-app/poly-lite/next -- start
    pm2 save
    ```

-----

## 第四阶段：Cloudflare Tunnel 内网穿透

这一步让我们无需暴露服务器 IP 即可对外服务，且解决了 502 报错。

1.  **安装连接器**

      * 在 Cloudflare Zero Trust -\> Networks -\> Tunnels 创建隧道。
      * 服务器运行安装命令 (`curl ... && sudo cloudflared service install ...`)。

2.  **配置公共主机名 (Public Hostname)**

      * **Subdomain**: `app` | **Domain**: `polylite.xyz`
      * **Service Type**: **HTTP** (注意不是 HTTPS)
      * **URL**: **127.0.0.1:3000** (使用 IP 代替 localhost 避免 IPv6 解析错误)

3.  **强制刷新 DNS**

      * 遇到 `DNS_PROBE_FINISHED_NXDOMAIN` 时，通过“删除主机名路由 -\> 重新添加”的操作，强制 Cloudflare 生成了 DNS 记录。

-----

## 第五阶段：安全加固 (Zero Trust)

这一步给全开放的网站加上了“防盗门”。

1.  **添加应用程序**

      * 位置：Zero Trust -\> Access -\> Applications -\> Self-hosted。
      * 域名匹配：`app.polylite.xyz`。

2.  **设置访问策略**

      * 策略名：Only Me。
      * 规则：**Selector: Email** -\> **Value: 你的邮箱地址**。

3.  **忽略警告**

      * 配置时提示“未找到 DNS 记录”，直接忽略并保存，因为隧道实际上已经通了。

-----

## 🎉 最终成果

  * **访问地址**: `https://app.polylite.xyz`
  * **访问体验**: 打开网页 -\> Cloudflare 拦截 -\> 输入邮箱 -\> 填验证码 -\> 成功进入 Next.js 系统。
  * **维护方式**:
      * **更新代码**: 在服务器执行 `/root/deploy.sh`。
      * **查看日志**: `pm2 logs next-app`。
      * **查看数据库**: 就在 `/var/www/next-app/poly-lite/poly_data.db`。

**现在的你，已经拥有了一套既有极速体验（香港 CN2/优化线路），又有企业级安全（Cloudflare Zero Trust），且维护极其简单的全栈系统！**

下一步，你可以安心地去喝杯咖啡，享受你的成果了。如果未来有任何新想法，Gemini 随时待命！☕️