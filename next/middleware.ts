import { NextRequest, NextResponse } from 'next/server'

export function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl
  // 已经在手机端路由或 API 路由，不处理
  if (pathname.startsWith('/m') || pathname.startsWith('/api') || pathname.startsWith('/_next')) {
    return NextResponse.next()
  }
  // 检测 User-Agent 判断是否为移动设备
  const ua = request.headers.get('user-agent') || ''
  const isMobile = /iPhone|iPad|iPod|Android|webOS|BlackBerry|IEMobile|Opera Mini/i.test(ua)
  if (isMobile) {
    // 重定向到手机端路由
    const url = request.nextUrl.clone()
    url.pathname = '/m' + pathname
    return NextResponse.redirect(url)
  }
  return NextResponse.next()
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|icons|images).*)'],
}
