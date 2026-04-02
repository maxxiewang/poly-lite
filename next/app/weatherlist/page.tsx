'use client'

import { useState, useEffect } from 'react'
import { PCLayout } from '@/components/layout/PCLayout'

interface City {
  id: number
  nameEn: string
  nameCn: string
  country: string
  countryEn: string
  timezone: string
  utcOffset: string
}

const cities: City[] = [
  {
    id: 1,
    nameEn: 'Wellington',
    nameCn: '惠灵顿',
    country: '🇳🇿 新西兰',
    countryEn: 'New Zealand',
    timezone: 'Pacific/Auckland',
    utcOffset: 'UTC+12',
  },
  {
    id: 2,
    nameEn: 'Seoul',
    nameCn: '首尔',
    country: '🇰🇷 韩国',
    countryEn: 'South Korea',
    timezone: 'Asia/Seoul',
    utcOffset: 'UTC+9',
  },
  {
    id: 3,
    nameEn: 'Tokyo',
    nameCn: '东京',
    country: '🇯🇵 日本',
    countryEn: 'Japan',
    timezone: 'Asia/Tokyo',
    utcOffset: 'UTC+9',
  },
  {
    id: 4,
    nameEn: 'Beijing',
    nameCn: '北京',
    country: '🇨🇳 中国',
    countryEn: 'China',
    timezone: 'Asia/Shanghai',
    utcOffset: 'UTC+8',
  },
  {
    id: 5,
    nameEn: 'Chengdu',
    nameCn: '成都',
    country: '🇨🇳 中国',
    countryEn: 'China',
    timezone: 'Asia/Shanghai',
    utcOffset: 'UTC+8',
  },
  {
    id: 6,
    nameEn: 'Chongqing',
    nameCn: '重庆',
    country: '🇨🇳 中国',
    countryEn: 'China',
    timezone: 'Asia/Shanghai',
    utcOffset: 'UTC+8',
  },
  {
    id: 7,
    nameEn: 'Shanghai',
    nameCn: '上海',
    country: '🇨🇳 中国',
    countryEn: 'China',
    timezone: 'Asia/Shanghai',
    utcOffset: 'UTC+8',
  },
  {
    id: 8,
    nameEn: 'Shenzhen',
    nameCn: '深圳',
    country: '🇨🇳 中国',
    countryEn: 'China',
    timezone: 'Asia/Shanghai',
    utcOffset: 'UTC+8',
  },
  {
    id: 9,
    nameEn: 'Taipei',
    nameCn: '台北',
    country: '🇨🇳 中国',
    countryEn: 'China',
    timezone: 'Asia/Taipei',
    utcOffset: 'UTC+8',
  },
  {
    id: 10,
    nameEn: 'Wuhan',
    nameCn: '武汉',
    country: '🇨🇳 中国',
    countryEn: 'China',
    timezone: 'Asia/Shanghai',
    utcOffset: 'UTC+8',
  },
  {
    id: 11,
    nameEn: 'Hong Kong',
    nameCn: '香港',
    country: '🇭🇰 中国香港',
    countryEn: 'Hong Kong',
    timezone: 'Asia/Hong_Kong',
    utcOffset: 'UTC+8',
  },
  {
    id: 12,
    nameEn: 'Singapore',
    nameCn: '新加坡',
    country: '🇸🇬 新加坡',
    countryEn: 'Singapore',
    timezone: 'Asia/Singapore',
    utcOffset: 'UTC+8',
  },
  {
    id: 13,
    nameEn: 'Lucknow',
    nameCn: '勒克瑙',
    country: '🇮🇳 印度',
    countryEn: 'India',
    timezone: 'Asia/Kolkata',
    utcOffset: 'UTC+5:30',
  },
  {
    id: 14,
    nameEn: 'Moscow',
    nameCn: '莫斯科',
    country: '🇷🇺 俄罗斯',
    countryEn: 'Russia',
    timezone: 'Europe/Moscow',
    utcOffset: 'UTC+3',
  },
  {
    id: 15,
    nameEn: 'Ankara',
    nameCn: '安卡拉',
    country: '🇹🇷 土耳其',
    countryEn: 'Turkey',
    timezone: 'Europe/Istanbul',
    utcOffset: 'UTC+3',
  },
  {
    id: 16,
    nameEn: 'Istanbul',
    nameCn: '伊斯坦布尔',
    country: '🇹🇷 土耳其',
    countryEn: 'Turkey',
    timezone: 'Europe/Istanbul',
    utcOffset: 'UTC+3',
  },
  {
    id: 17,
    nameEn: 'Tel Aviv',
    nameCn: '特拉维夫',
    country: '🇮🇱 以色列',
    countryEn: 'Israel',
    timezone: 'Asia/Jerusalem',
    utcOffset: 'UTC+2',
  },
  {
    id: 18,
    nameEn: 'Warsaw',
    nameCn: '华沙',
    country: '🇵🇱 波兰',
    countryEn: 'Poland',
    timezone: 'Europe/Warsaw',
    utcOffset: 'UTC+1',
  },
  {
    id: 19,
    nameEn: 'Paris',
    nameCn: '巴黎',
    country: '🇫🇷 法国',
    countryEn: 'France',
    timezone: 'Europe/Paris',
    utcOffset: 'UTC+1',
  },
  {
    id: 20,
    nameEn: 'Milan',
    nameCn: '米兰',
    country: '🇮🇹 意大利',
    countryEn: 'Italy',
    timezone: 'Europe/Rome',
    utcOffset: 'UTC+1',
  },
  {
    id: 21,
    nameEn: 'Munich',
    nameCn: '慕尼黑',
    country: '🇩🇪 德国',
    countryEn: 'Germany',
    timezone: 'Europe/Berlin',
    utcOffset: 'UTC+1',
  },
  {
    id: 22,
    nameEn: 'Madrid',
    nameCn: '马德里',
    country: '🇪🇸 西班牙',
    countryEn: 'Spain',
    timezone: 'Europe/Madrid',
    utcOffset: 'UTC+1',
  },
  {
    id: 23,
    nameEn: 'London',
    nameCn: '伦敦',
    country: '🇬🇧 英国',
    countryEn: 'UK',
    timezone: 'Europe/London',
    utcOffset: 'UTC+0',
  },
  {
    id: 24,
    nameEn: 'Buenos Aires',
    nameCn: '布宜诺斯艾利斯',
    country: '🇦🇷 阿根廷',
    countryEn: 'Argentina',
    timezone: 'America/Argentina/Buenos_Aires',
    utcOffset: 'UTC-3',
  },
  {
    id: 25,
    nameEn: 'Sao Paulo',
    nameCn: '圣保罗',
    country: '🇧🇷 巴西',
    countryEn: 'Brazil',
    timezone: 'America/Sao_Paulo',
    utcOffset: 'UTC-3',
  },
  {
    id: 26,
    nameEn: 'Toronto',
    nameCn: '多伦多',
    country: '🇨🇦 加拿大',
    countryEn: 'Canada',
    timezone: 'America/Toronto',
    utcOffset: 'UTC-5',
  },
  {
    id: 27,
    nameEn: 'NYC',
    nameCn: '纽约',
    country: '🇺🇸 美国',
    countryEn: 'USA',
    timezone: 'America/New_York',
    utcOffset: 'UTC-5',
  },
  {
    id: 28,
    nameEn: 'Miami',
    nameCn: '迈阿密',
    country: '🇺🇸 美国',
    countryEn: 'USA',
    timezone: 'America/New_York',
    utcOffset: 'UTC-5',
  },
  {
    id: 29,
    nameEn: 'Atlanta',
    nameCn: '亚特兰大',
    country: '🇺🇸 美国',
    countryEn: 'USA',
    timezone: 'America/New_York',
    utcOffset: 'UTC-5',
  },
  {
    id: 30,
    nameEn: 'Chicago',
    nameCn: '芝加哥',
    country: '🇺🇸 美国',
    countryEn: 'USA',
    timezone: 'America/Chicago',
    utcOffset: 'UTC-6',
  },
  {
    id: 31,
    nameEn: 'Austin',
    nameCn: '奥斯汀',
    country: '🇺🇸 美国',
    countryEn: 'USA',
    timezone: 'America/Chicago',
    utcOffset: 'UTC-6',
  },
  {
    id: 32,
    nameEn: 'Dallas',
    nameCn: '达拉斯',
    country: '🇺🇸 美国',
    countryEn: 'USA',
    timezone: 'America/Chicago',
    utcOffset: 'UTC-6',
  },
  {
    id: 33,
    nameEn: 'Houston',
    nameCn: '休斯顿',
    country: '🇺🇸 美国',
    countryEn: 'USA',
    timezone: 'America/Chicago',
    utcOffset: 'UTC-6',
  },
  {
    id: 34,
    nameEn: 'Mexico City',
    nameCn: '墨西哥城',
    country: '🇲🇽 墨西哥',
    countryEn: 'Mexico',
    timezone: 'America/Mexico_City',
    utcOffset: 'UTC-6',
  },
  {
    id: 35,
    nameEn: 'Denver',
    nameCn: '丹佛',
    country: '🇺🇸 美国',
    countryEn: 'USA',
    timezone: 'America/Denver',
    utcOffset: 'UTC-7',
  },
  {
    id: 36,
    nameEn: 'Los Angeles',
    nameCn: '洛杉矶',
    country: '🇺🇸 美国',
    countryEn: 'USA',
    timezone: 'America/Los_Angeles',
    utcOffset: 'UTC-8',
  },
  {
    id: 37,
    nameEn: 'San Francisco',
    nameCn: '旧金山',
    country: '🇺🇸 美国',
    countryEn: 'USA',
    timezone: 'America/Los_Angeles',
    utcOffset: 'UTC-8',
  },
  {
    id: 38,
    nameEn: 'Seattle',
    nameCn: '西雅图',
    country: '🇺🇸 美国',
    countryEn: 'USA',
    timezone: 'America/Los_Angeles',
    utcOffset: 'UTC-8',
  },
]

function formatLocalTime(timezone: string): string {
  try {
    const now = new Date()
    return now.toLocaleTimeString('zh-CN', {
      timeZone: timezone,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    })
  } catch {
    return '--:--:--'
  }
}

function formatLocalDate(timezone: string): string {
  try {
    const now = new Date()
    return now.toLocaleDateString('zh-CN', {
      timeZone: timezone,
      month: 'short',
      day: 'numeric',
      weekday: 'short',
    })
  } catch {
    return '--'
  }
}

function getFormattedDateForUrl(): string {
  const now = new Date()
  const months = [
    'january',
    'february',
    'march',
    'april',
    'may',
    'june',
    'july',
    'august',
    'september',
    'october',
    'november',
    'december',
  ]
  const month = months[now.getMonth()]
  const day = now.getDate()
  const year = now.getFullYear()
  return `${month}-${day}-${year}`
}

export default function WeatherListPage() {
  const [currentTimes, setCurrentTimes] = useState<Record<number, string>>({})
  const [currentDates, setCurrentDates] = useState<Record<number, string>>({})
  const [todayUrlDate, setTodayUrlDate] = useState<string>('')

  useEffect(() => {
    setTodayUrlDate(getFormattedDateForUrl())
    const updateTimes = () => {
      const times: Record<number, string> = {}
      const dates: Record<number, string> = {}
      cities.forEach((city) => {
        times[city.id] = formatLocalTime(city.timezone)
        dates[city.id] = formatLocalDate(city.timezone)
      })
      setCurrentTimes(times)
      setCurrentDates(dates)
    }

    updateTimes()
    const interval = setInterval(updateTimes, 1000)
    return () => clearInterval(interval)
  }, [])

  return (
    <PCLayout>
      <main className="min-h-[calc(100vh-80px)] bg-gray-50 pt-20">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4">
          <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
            <div className="px-4 py-3 border-b border-gray-200 bg-gradient-to-r from-teal-500/5 to-cyan-500/5">
              <h1 className="text-lg font-bold text-gray-900">全球城市时间列表</h1>
              <p className="text-xs text-gray-500 mt-0.5">实时显示各城市当地时间（按UTC+12至UTC-8排列）</p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-gray-50">
                  <tr>
                    <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase tracking-wider w-12">
                      序号
                    </th>
                    <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                      城市信息
                    </th>
                    <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase tracking-wider w-20">
                      时区
                    </th>
                    <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase tracking-wider w-28">
                      日期
                    </th>
                    <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase tracking-wider w-40">
                      时间
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200">
                  {cities.map((city) => (
                    <tr key={city.id} className="hover:bg-gray-50/50 transition-colors">
                      <td className="px-3 py-1.5 text-xs text-gray-500 text-center">{city.id}</td>
                      <td className="px-3 py-1.5">
                        <a
                          href={`https://polymarket.com/event/highest-temperature-in-${city.nameEn
                            .toLowerCase()
                            .replace(/\s+/g, '-')}-on-${todayUrlDate}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-center gap-1.5 flex-wrap hover:text-teal-600 transition-colors cursor-pointer"
                        >
                          <span className="text-sm text-gray-700">{city.country.split(' ')[0]}</span>
                          <span className="text-sm font-medium text-gray-900 hover:underline">{city.nameEn}</span>
                          <span className="text-gray-300 text-xs">|</span>
                          <span className="text-sm text-gray-700">{city.nameCn}</span>
                        </a>
                      </td>
                      <td className="px-3 py-1.5 text-xs text-gray-500 font-mono">{city.utcOffset}</td>
                      <td className="px-3 py-1.5 text-xs text-gray-500">{currentDates[city.id] || '--'}</td>
                      <td className="px-3 py-1.5">
                        <span className="text-xl font-mono text-teal-600 font-bold tracking-wide">
                          {currentTimes[city.id] || '--:--:--'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </main>
    </PCLayout>
  )
}
