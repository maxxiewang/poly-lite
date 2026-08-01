推荐采用单服务器方案，同时运行Next.js和Python推理服务。

| 项目 | 推荐配置 |
|---|---|
| 地域 | 腾讯云国际站·中国香港 |
| 产品 | Lighthouse轻量应用服务器 |
| CPU | 2 vCPU |
| 内存 | 4GB RAM |
| 系统盘 | 80–100GB SSD |
| 公网带宽 | 20–30Mbps或以上 |
| 月流量 | 500GB以上即可 |
| CPU架构 | x86_64 |
| 操作系统 | Ubuntu 22.04 LTS或24.04 LTS |
| Swap | 2–4GB |
| GPU | 不需要 |
| 公网IP | 需要 |
| 备份 | 定期快照，至少保留2份 |
| 防火墙 | 仅开放22、80、443 |
| Python接口 | 仅监听`127.0.0.1:8000`，不开放公网 |

部署规划：

```text
2核4GB服务器
├── Nginx
├── Next.js / PM2
├── Node定时任务
├── Python推理API / systemd
│   ├── PyTorch或ONNX Runtime
│   └── LightGBM
├── 最近24–48小时METAR/TAF
└── 模型文件
```

运行环境建议：

```text
Node.js 20 LTS
Python 3.11
Nginx
PM2
systemd
Git
2–4GB Swap
```

购买时的优先级：

1. 4GB内存必须保证。
2. 选择x86_64 Linux。
3. SSD至少40GB，推荐80GB以上。
4. 带宽20Mbps已经足够。
5. CPU两核即可，不需要GPU。

如果2核4GB和4核8GB价格差距很小，可以选择4核8GB，为更多机场和定时任务预留空间；否则2核4GB是当前性价比最高的选择。