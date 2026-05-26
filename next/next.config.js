/** @type {import('next').NextConfig} */
const nextConfig = {
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'app.polylite.xyz',
      },
    ],
    unoptimized: true,
  },
  experimental: {
    instrumentationHook: true,
  },
}

module.exports = nextConfig
