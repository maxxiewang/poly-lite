import type { Metadata } from 'next'
import { Inter } from 'next/font/google'
import './globals.css'
import { Providers } from './providers'
import { Toaster } from 'sonner'
import { SiteTitle } from '@/components/SiteTitle'
import { SITE_TITLE_BASE, siteTitleScript } from '@/utils/site-title'

const inter = Inter({ subsets: ['latin'] })

export const metadata: Metadata = {
  title: SITE_TITLE_BASE,
  description: 'Polylite',
  icons: {
    icon: '/icons/polyicon.svg',
    apple: [
      { url: '/icons/apple-touch-icon.svg', sizes: '180x180', type: 'image/svg+xml' },
    ],
  },
}

const themeInitScript = `(function(){try{var t=localStorage.getItem('theme');if(t==='dark'||(!t&&window.matchMedia('(prefers-color-scheme: dark)').matches)){document.documentElement.classList.add('dark')}}catch(e){}})();`

// 按访问域名（hk.polylite.xyz / swe.polylite.xyz）把部署地区写进标签页标题。
const siteTitleInitScript = siteTitleScript()

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <body className={inter.className}>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
        <script dangerouslySetInnerHTML={{ __html: siteTitleInitScript }} />
        <Providers>
          <SiteTitle />
          {children}
          <Toaster position="top-center" richColors />
        </Providers>
      </body>
    </html>
  )
}
