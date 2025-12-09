/** @type {import('next').NextConfig} */
const nextConfig = {
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'polymarket-upload.s3.us-east-2.amazonaws.com',
      },
    ],
    // 禁用图片优化，避免 403 错误
    unoptimized: true,
  },
  // 不再需要代理到 FastAPI，所有 API 都在 Next.js 中实现
}

module.exports = nextConfig
