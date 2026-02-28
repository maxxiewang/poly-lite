#!/bin/bash

# Next.js 开发环境启动脚本
# 设置本地代理，仅用于开发环境

# 设置代理
export HTTP_PROXY=http://127.0.0.1:7897
export HTTPS_PROXY=http://127.0.0.1:7897

echo "=========================================="
echo "Next.js 开发环境启动"
echo "=========================================="
echo "代理已启用:"
echo "  HTTP_PROXY=$HTTP_PROXY"
echo "  HTTPS_PROXY=$HTTPS_PROXY"
echo "=========================================="
echo ""

# 启动 Next.js 开发服务器
npx next dev -p 3000
