'use client'

import { useEffect } from 'react'

import { siteDocumentTitle } from '@/utils/site-title'

// 根布局里的内联脚本已经在首次绘制前设置了标题；这里在水合完成后再次确认，
// 以免 React 对 <title> 的协调把标题改回 metadata 里的基础名 "Polylite"。
// 应用内没有客户端路由（导航都是普通 <a> 整页跳转），所以只需在挂载时执行一次。
export function SiteTitle() {
  useEffect(() => {
    document.title = siteDocumentTitle(window.location.hostname)
  }, [])

  return null
}
