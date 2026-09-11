'use client'

import { useEffect } from 'react'
import { usePathname } from 'next/navigation'

import { titleForHostname } from '@/utils/site-title'

/**
 * 标签页标题跟着访问域名走（hk.polylite.xyz → Polylite · 香港）。
 *
 * 客户端路由切换时 Next 会重新应用路由 metadata，把标题改回 "Polylite"，所以不能
 * 只在挂载时写一次：这里以 pathname 为依赖，每次路由变化后重写；再补一次下一帧的
 * 确认，避免被同一次提交里稍后执行的 head 逻辑盖掉。
 */
export function SiteTitle() {
  const pathname = usePathname()

  useEffect(() => {
    const title = titleForHostname(window.location.hostname)
    if (!title) return
    const apply = () => {
      document.title = title
    }
    apply()
    const frame = requestAnimationFrame(apply)
    return () => cancelAnimationFrame(frame)
  }, [pathname])

  return null
}
