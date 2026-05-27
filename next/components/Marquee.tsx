'use client'

import { useEffect, useRef, useState } from 'react'

interface MarqueeItem {
  id: string
  content: string
  type: 'up' | 'down'
}

interface MarqueeProps {
  items: MarqueeItem[]
  speed?: number // 像素/秒
  pauseOnHover?: boolean
}

export function Marquee({ items, speed = 50, pauseOnHover = true }: MarqueeProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const [displayItems, setDisplayItems] = useState<MarqueeItem[]>([])
  const [isVisible, setIsVisible] = useState(false)
  const [isPaused, setIsPaused] = useState(false)
  const animationRef = useRef<number>()
  const positionRef = useRef<number>(0)
  const seenIdsRef = useRef<Set<string>>(new Set())

  // 合并新 item，用 state 驱动渲染
  useEffect(() => {
    if (items.length === 0) return
    const newItems = items.filter((item) => !seenIdsRef.current.has(item.id))
    if (newItems.length === 0) return
    newItems.forEach((item) => seenIdsRef.current.add(item.id))
    setDisplayItems((prev) => [...prev, ...newItems])
    setIsVisible(true)
    // 有新内容时从头开始滚
    positionRef.current = 0
  }, [items])

  useEffect(() => {
    if (!isVisible || !containerRef.current || !contentRef.current || displayItems.length === 0) return

    const container = containerRef.current
    const content = contentRef.current

    // 等 DOM 更新后再读宽度
    const start = () => {
      const containerWidth = container.offsetWidth
      const contentWidth = content.scrollWidth // 不除以2，只滚一遍

      if (positionRef.current === 0) {
        positionRef.current = containerWidth
      }

      const animate = () => {
        if (!isPaused) {
          positionRef.current -= speed / 60

          // 滚完一遍后隐藏
          if (positionRef.current <= -contentWidth) {
            setIsVisible(false)
            setDisplayItems([])
            positionRef.current = 0
            return
          }

          content.style.transform = `translateX(${positionRef.current}px)`
        }
        animationRef.current = requestAnimationFrame(animate)
      }

      animationRef.current = requestAnimationFrame(animate)
    }

    const raf = requestAnimationFrame(start)

    return () => {
      cancelAnimationFrame(raf)
      if (animationRef.current) cancelAnimationFrame(animationRef.current)
    }
  }, [isVisible, displayItems, speed, isPaused])

  if (!isVisible || displayItems.length === 0) return null

  return (
    <div
      ref={containerRef}
      className="fixed top-0 left-0 right-0 z-[9999] h-10 overflow-hidden flex items-center"
      style={{ background: 'linear-gradient(90deg, #0f172a 0%, #1e293b 100%)' }}
      onMouseEnter={() => pauseOnHover && setIsPaused(true)}
      onMouseLeave={() => pauseOnHover && setIsPaused(false)}
    >
      {/* 左侧 LIVE 标签 */}
      <div className="flex-shrink-0 flex items-center gap-1.5 px-3 border-r border-slate-600">
        <span className="w-1.5 h-1.5 rounded-full bg-red-500 animate-pulse" />
        <span className="text-xs font-bold tracking-widest text-slate-400 uppercase">Alert</span>
      </div>
      <div ref={contentRef} className="flex items-center whitespace-nowrap will-change-transform">
        {displayItems.map((item) => (
          <span
            key={item.id}
            className="inline-flex items-center gap-2 px-4 mx-3 text-sm font-semibold whitespace-nowrap"
          >
            <span className={`text-lg leading-none ${item.type === 'up' ? 'text-red-400' : 'text-sky-400'}`}>
              {item.type === 'up' ? '▲' : '▼'}
            </span>
            <span className="text-slate-100">{item.content}</span>
            <span className="w-px h-4 bg-slate-600 ml-1" />
          </span>
        ))}
      </div>
    </div>
  )
}
