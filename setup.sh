#!/bin/bash
#
# 首次环境配置脚本
# 该脚本用于配置 poly-lite 项目的首次环境，包括安装依赖、配置日志轮转等。
#
echo "🔧 首次环境配置..."

# 1. 安装 pm2-logrotate
pm2 install pm2-logrotate

# 2. 配置日志轮转
pm2 set pm2-logrotate:max_size 50M
pm2 set pm2-logrotate:retain 10
pm2 set pm2-logrotate:compress true

# 3. 创建日志目录
sudo mkdir -p /var/log/poly-lite
sudo chown $USER:$USER /var/log/poly-lite

echo "✅ 首次配置完成！"