'use client'

import { useEffect, useState } from 'react'

/**
 * 按固定步长跳动的浏览器时钟，返回**对齐到步长起点**的时刻。
 *
 * 返回值只在跨过步长边界时才变化，所以以秒为步长使用时，同一秒内的重复触发不会造成
 * 多余渲染；步长本身可以按需要选（回测抽屉用 1s，需要更省时可传 60_000）。
 * 定时器对齐到边界再起跳，避免每秒漂移。
 */
export function useIntervalClock(intervalMs = 1_000) {
  const [now, setNow] = useState(() => new Date(Math.floor(Date.now() / intervalMs) * intervalMs))

  useEffect(() => {
    let intervalId: number | undefined
    const timeoutId = window.setTimeout(() => {
      setNow(new Date(Math.floor(Date.now() / intervalMs) * intervalMs))
      intervalId = window.setInterval(() => setNow(new Date(Math.floor(Date.now() / intervalMs) * intervalMs)), intervalMs)
    }, intervalMs - (Date.now() % intervalMs))
    return () => {
      window.clearTimeout(timeoutId)
      if (intervalId !== undefined) window.clearInterval(intervalId)
    }
  }, [intervalMs])

  return now
}
