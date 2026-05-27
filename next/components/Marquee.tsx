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
  const [isVisible, setIsVisible] = useState(false)
  const [isPaused, setIsPaused] = useState(false)
  const animationRef = useRef<number>()
  const positionRef = useRef<number>(0)
  const itemsRef = useRef<MarqueeItem[]>([])

  // 只在 items 从空变为非空时显示，避免频繁重置
  useEffect(() => {
    if (items.length === 0) {
      setIsVisible(false)
      itemsRef.current = []
      return
    }
    // 合并新项目到现有队列，避免重置动画
    const existingIds = new Set(itemsRef.current.map((i) => i.id))
    const newItems = items.filter((item) => !existingIds.has(item.id))
    if (newItems.length > 0 || itemsRef.current.length === 0) {
      itemsRef.current = [...itemsRef.current, ...newItems]
    }
    setIsVisible(true)
  }, [items])

  useEffect(() => {
    if (!isVisible || !containerRef.current || !contentRef.current || itemsRef.current.length === 0) return

    const container = containerRef.current
    const content = contentRef.current
    const containerWidth = container.offsetWidth
    const contentWidth = content.scrollWidth / 2 // 因为有重复内容

    // 初始化位置
    if (positionRef.current === 0) {
      positionRef.current = containerWidth
    }

    const animate = () => {
      if (!isPaused) {
        positionRef.current -= speed / 60 // 60fps

        if (positionRef.current <= -contentWidth) {
          positionRef.current = containerWidth
        }

        content.style.transform = `translateX(${positionRef.current}px)`
      }
      animationRef.current = requestAnimationFrame(animate)
    }

    animationRef.current = requestAnimationFrame(animate)

    return () => {
      if (animationRef.current) {
        cancelAnimationFrame(animationRef.current)
      }
    }
  }, [isVisible, speed, isPaused])

  if (!isVisible || itemsRef.current.length === 0) return null

  // 复制内容以实现无缝滚动
  const renderContent = () => (
    <>
      {itemsRef.current.map((item) => (
        <span
          key={item.id}
          className={`inline-flex items-center gap-1 px-4 py-1 mx-2 rounded-full text-sm font-medium whitespace-nowrap ${
            item.type === 'up'
              ? 'bg-red-100 text-red-700 border border-red-200'
              : 'bg-yellow-100 text-yellow-700 border border-yellow-200'
          }`}
        >
          <span className={item.type === 'up' ? 'text-red-500' : 'text-yellow-500'}>
            {item.type === 'up' ? '↑' : '↓'}
          </span>
          {item.content}
        </span>
      ))}
    </>
  )

  return (
    <div
      ref={containerRef}
      className="w-full h-10 bg-gray-900 overflow-hidden flex items-center"
      onMouseEnter={() => pauseOnHover && setIsPaused(true)}
      onMouseLeave={() => pauseOnHover && setIsPaused(false)}
    >
      <div ref={contentRef} className="flex items-center whitespace-nowrap will-change-transform">
        {renderContent()}
        {renderContent()} {/* 重复内容实现无缝滚动 */}
      </div>
    </div>
  )
}
