# Poly Lite - Next.js 前端

这是 Poly Lite 项目的 Next.js 前端重构版本。

## 技术栈

- **框架**: Next.js 14 (App Router)
- **语言**: TypeScript
- **样式**: Tailwind CSS
- **状态管理**: TanStack Query (React Query)
- **UI 图标**: Lucide React
- **HTTP 客户端**: Axios

## 项目结构

```
next/
├── app/                    # Next.js App Router
│   ├── layout.tsx         # 根布局
│   ├── page.tsx           # 首页（赛事列表）
│   ├── providers.tsx      # React Query Provider
│   ├── globals.css        # 全局样式
│   └── event/[id]/        # 赛事详情页
│       └── page.tsx
├── components/            # React 组件
│   └── events/
│       ├── EventsList.tsx    # 赛事列表
│       ├── EventCard.tsx     # 赛事卡片
│       ├── EventFilters.tsx  # 筛选器
│       └── EventDetail.tsx   # 赛事详情
├── services/              # API 服务层
│   ├── api-client.ts      # Axios 实例
│   └── event-service.ts   # 赛事相关 API
├── types/                 # TypeScript 类型定义
│   └── event.ts
├── utils/                 # 工具函数
│   ├── formatters.ts      # 格式化函数
│   └── cn.ts              # className 合并
└── next.config.js         # Next.js 配置（包含 API 代理）

## 开始使用

### 1. 安装依赖

```bash
npm install
```

### 2. 启动开发服务器

```bash
npm run dev
```

应用将在 http://localhost:3000 启动

### 3. 确保后端运行

确保 FastAPI 后端在 http://localhost:8000 运行：

```bash
cd ../backend
python main.py
```

## API 代理配置

Next.js 配置了 API 代理，将 `/api/backend/*` 的请求代理到 FastAPI 后端：

```javascript
// next.config.js
async rewrites() {
  return [
    {
      source: '/api/backend/:path*',
      destination: 'http://localhost:8000/api/:path*',
    },
  ]
}
```

## 已实现功能

### ✅ 赛事列表页面
- 赛事数据展示
- 多维度筛选（日期、运动类型、交易量）
- 同步赛事数据
- 响应式设计

### ✅ 赛事详情页面
- 赛事基本信息
- TOP 持仓者列表
- 同步持仓数据
- 采集用户画像（后台任务）
- 跳转到 PolymarketAnalytics

### 🚧 待实现功能
- 用户画像页面（后续版本）
- 用户列表页面（后续版本）
- Alpha 评分页面（后续版本）
- 移动端优化

## 与原 Vue 版本的差异

1. **技术栈**: Vue 3 → React 18 + Next.js 14
2. **UI 库**: Element Plus → Tailwind CSS + 自定义组件
3. **状态管理**: Pinia → TanStack Query
4. **路由**: Vue Router → Next.js App Router
5. **构建工具**: Vite → Next.js (Turbopack)

## 开发注意事项

1. **API 调用**: 所有 API 请求通过 `/api/backend` 前缀代理到 FastAPI
2. **图片优化**: 使用 Next.js Image 组件自动优化图片
3. **TypeScript**: 严格模式，确保类型安全
4. **样式**: 使用 Tailwind CSS，遵循设计系统

## 构建部署

### 构建生产版本

```bash
npm run build
```

### 启动生产服务器

```bash
npm start
```

### 部署到 Vercel

1. 推送代码到 GitHub
2. 在 Vercel 导入项目
3. 配置环境变量（如果需要）
4. 部署

**注意**: 部署到 Vercel 时，需要单独部署 FastAPI 后端，并更新 API 代理配置。

## 故障排查

### TypeScript 错误

如果遇到 TypeScript 错误，尝试：

```bash
# 删除 .next 目录
rm -rf .next

# 重新安装依赖
npm install

# 重启开发服务器
npm run dev
```

### API 请求失败

1. 确认 FastAPI 后端正在运行
2. 检查 `next.config.js` 中的代理配置
3. 查看浏览器控制台和 Network 面板

## 贡献

欢迎提交 Issue 和 Pull Request！
