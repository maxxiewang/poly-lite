#!/bin/bash

# 初始化日志目录
LOG_DIR="/var/log/poly-lite"

echo "📁 检查并创建日志目录..."

# 创建日志目录（如果不存在）
if [ ! -d "$LOG_DIR" ]; then
  echo "创建日志目录: $LOG_DIR"
  sudo mkdir -p "$LOG_DIR"
else
  echo "日志目录已存在: $LOG_DIR"
fi

# 设置权限（允许当前用户写入）
echo "设置日志目录权限..."
sudo chown -R $USER:$USER "$LOG_DIR"
sudo chmod -R 755 "$LOG_DIR"

# 列出日志目录内容
echo ""
echo "📋 日志目录内容:"
ls -lh "$LOG_DIR"

echo ""
echo "✅ 日志目录初始化完成！"
echo "📂 日志目录路径: $LOG_DIR"
