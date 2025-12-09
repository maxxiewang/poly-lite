# 启动说明

## ⚠️ Node.js 版本要求

Next.js 14 需要 **Node.js >= 18.17.0**

当前系统 Node.js 版本: **v16.13.0** ❌

## 解决方案

### 方案 1: 升级 Node.js (推荐)

1. 下载并安装 Node.js 18 或更高版本
   - 官网: https://nodejs.org/
   - 推荐: LTS 版本 (v20.x)

2. 安装后验证版本:
   ```bash
   node -v  # 应该显示 >= v18.17.0
   ```

3. 重新安装依赖:
   ```bash
   cd e:\Python_app\poly-lite\next
   npm install
   npm run dev
   ```

### 方案 2: 使用 nvm 管理多个 Node.js 版本

1. 安装 nvm-windows
   - 下载: https://github.com/coreybutler/nvm-windows/releases

2. 安装 Node.js 18:
   ```bash
   nvm install 18
   nvm use 18
   ```

3. 启动项目:
   ```bash
   npm run dev
   ```

### 方案 3: 降级 Next.js 版本 (不推荐)

如果无法升级 Node.js，可以降级到 Next.js 13:

1. 修改 `package.json`:
   ```json
   {
     "dependencies": {
       "next": "13.5.0",
       ...
     }
   }
   ```

2. 重新安装:
   ```bash
   npm install
   npm run dev
   ```

**注意**: Next.js 13 可能缺少一些新特性。

## 启动步骤

### 1. 确保 Node.js 版本正确

```bash
node -v  # >= v18.17.0
```

### 2. 启动 FastAPI 后端

在另一个终端窗口:

```bash
cd e:\Python_app\poly-lite\backend
python main.py
```

后端应该在 http://localhost:8000 运行

### 3. 启动 Next.js 前端

```bash
cd e:\Python_app\poly-lite\next
npm run dev
```

前端将在 http://localhost:3000 启动

### 4. 访问应用

打开浏览器访问: http://localhost:3000

## 常见问题

### Q: 为什么需要 Node.js 18+?

A: Next.js 14 使用了 Node.js 18+ 的新特性，包括:
- Fetch API
- Web Streams
- 更好的性能优化

### Q: 可以使用 Yarn 或 pnpm 吗?

A: 可以！
```bash
# 使用 Yarn
yarn install
yarn dev

# 使用 pnpm
pnpm install
pnpm dev
```

### Q: 端口被占用怎么办?

A: 修改启动命令:
```bash
npm run dev -- -p 3001  # 使用 3001 端口
```

## 项目结构

```
next/
├── app/              # Next.js 页面
├── components/       # React 组件
├── services/         # API 服务
├── types/           # TypeScript 类型
├── utils/           # 工具函数
└── public/          # 静态资源
```

## 下一步

1. ✅ 升级 Node.js 到 18+
2. ✅ 启动后端和前端
3. ✅ 访问 http://localhost:3000
4. ✅ 测试赛事列表和详情页面
5. 🚧 后续添加更多功能

## 需要帮助?

如有问题，请查看:
- README.md - 项目文档
- Next.js 文档: https://nextjs.org/docs
- React Query 文档: https://tanstack.com/query/latest
