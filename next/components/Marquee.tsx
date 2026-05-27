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
  maxLoops?: number
  onComplete?: () => void
}

export function Marquee({ items, speed = 50, maxLoops = 3, onComplete }: MarqueeProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const [isVisible, setIsVisible] = useState(false)
  const [loopCount, setLoopCount] = useState(0)
  const animationRef = useRef<number>()

  useEffect(() => {
    if (items.length === 0) {
      setIsVisible(false)
      return
    }
    setIsVisible(true)
    setLoopCount(0)
  }, [items])

  useEffect(() => {
    if (!isVisible || !containerRef.current || !contentRef.current || items.length === 0) return

    const container = containerRef.current
    const content = contentRef.current
    const containerWidth = container.offsetWidth
    const contentWidth = content.scrollWidth / 2 // 因为有重复内容

    let position = containerWidth
    const duration = (containerWidth + contentWidth) / speed * 1000 // 毫秒

    const animate = () => {
      position -= speed / 60 // 60fps

      if (position <= -contentWidth) {
        position = containerWidth
        setLoopCount((prev) => {
          const next = prev + 1
          if (next >= maxLoops) {
            setIsVisible(false)
            onComplete?.()
          }
          return next
        })
      }

      content.style.transform = `translateX(${position}px)`
      animationRef.current = requestAnimationFrame(animate)
    }

    animationRef.current = requestAnimationFrame(animate)

    return () => {
      if (animationRef.current) {
        cancelAnimationFrame(animationRef.current)
      }
    }
  }, [isVisible, items, speed, maxLoops, onComplete])

  if (!isVisible || items.length === 0) return null

  // 复制内容以实现无缝滚动
  const renderContent = () => (
    <>
      {items.map((item) => (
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
    >
      <div ref={contentRef} className="flex items-center whitespace-nowrap will-change-transform">
        {renderContent()}
        {renderContent()} {/* 重复内容实现无缝滚动 */}
      </div>
    </div>
  )
}
