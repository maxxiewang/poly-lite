'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { Bell, BellOff, CloudSun, ExternalLink, MapPin, RefreshCw } from 'lucide-react'

import { WeatherCardShell } from '@/app/weatherlist/components/WeatherCardShell'
import type { City } from '@/app/weatherlist/types'
import type { NwpPanelData } from './NwpAnalysisPanel'

type RankedMarket = {
  id: string
  label: string
  question: string
  slug: string
  yesPrice: number | null
}

type TomorrowData = {
  date: string
  resolvedLocation: string
  coordinates: {
    lat: number | null
    lon: number | null
  }
  todayHighTempC: number | null
  todayLowTempC: number | null
  todayAvgTempC: number | null
  peakTimeLocal: string | null
  rawMinutelyFirst: {
    time: string
    values: Record<string, number | string | null>
  } | null
  rawHourlyFirst: {
    time: string
    values: Record<string, number | string | null>
  } | null
  currentHour: {
    time: string
    localTime: string
    temperature: number | null
    apparent: number | null
  } | null
  hourlyRows: Array<{
    time: string
    localTime: string
    temperature: number | null
    apparent: number | null
  }>
  peakHours: Array<{
    time: string
    localTime: string
    temperature: number | null
    apparent: number | null
  }>
}

type WeatherMarketRankingCardProps = {
  city: City
  href: string
  expanded: boolean
  onToggle: () => void
  onRefresh?: () => void
  onLoadTomorrow?: () => void
  onToggleTomorrowTracking?: () => void
  onLoadGeovis?: () => void
  localDate?: string
  localTime?: string
  loading?: boolean
  error?: string | null
  tomorrowLoading?: boolean
  tomorrowError?: string | null
  tomorrowData?: TomorrowData | null
  tomorrowTracked?: boolean
  tomorrowTrackingLoading?: boolean
  tomorrowTrackedCity?: {
    last_requested_at_utc: string | null
    next_requested_at_utc: string | null
    last_error: string | null
  } | null
  tomorrowHistory?: Array<{
    id: number
    requestedAtLocal: string
    todayHighTempC: number | null
    peakTempC: number | null
    peakTimeLocal: string | null
    source: string
  }>
  geovisLoading?: boolean
  geovisError?: string | null
  geovisData?: {
    cityId: number
    cityName: string
    airportCode: string | null
    timezone: string
    generatedAt: string
    requestTime: string | null
    rangeLabel: string
    coords: {
      lat: number | null
      lon: number | null
    }
    rows: Array<{
      time: string | null
      localTime: string
      wp: string | null
      tem: number | null
      ws: number | null
      ws_desc: string | null
      wd: number | null
      wd_desc: string | null
    }>
  } | null
  metarLoading?: boolean
  metarError?: string | null
  metarRows?: Array<{
    observed_at_utc: string
    observed_at_local: string
    temp_c: number | null
    dewpoint_c: number | null
    spread_c: number | null
    raw_text: string
  }>
  nwpData?: NwpPanelData | null
  topMarkets?: RankedMarket[]
  details?: ReactNode
}

function formatPercent(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '--'
  return `${(value * 100).toFixed(value >= 0.1 ? 1 : 2)}%`
}

function formatTemp(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '--'
  return `${value.toFixed(1)}°C`
}

function buildCompactMarketTitle(market: RankedMarket) {
  const compact = market.question
    .replace(/^Will the highest temperature in .*? be /i, '')
    .replace(/\?$/, '')
    .replace(/\s+on\s+[A-Za-z]+\s+\d{1,2}$/i, '')
  return compact || market.label
}

function probabilityWidth(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '0%'
  const clamped = Math.max(0, Math.min(1, value))
  return `${clamped * 100}%`
}

function formatMetric(value: number | null | undefined, digits = 1) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '--'
  return value.toFixed(digits)
}

function formatTomorrowSnapshotLine(label: string, snapshot: TomorrowData['rawMinutelyFirst'] | TomorrowData['rawHourlyFirst']) {
  if (!snapshot) return `${label}: --`
  const temperature = snapshot.values?.temperature
  return `${snapshot.time}\n${typeof temperature === 'number' ? `${temperature.toFixed(2)}°C` : '--'}`
}

function isShanghaiTimeZone(city: City) {
  return city.timezone === 'Asia/Shanghai'
}

function formatTomorrowSnapshotTemperatureCompact(snapshot: TomorrowData['rawMinutelyFirst'] | TomorrowData['rawHourlyFirst']) {
  const temperature = snapshot?.values?.temperature
  if (typeof temperature !== 'number' || !Number.isFinite(temperature)) return '--'
  return `${temperature.toFixed(2)}°C`
}

function getGeovisChart(points: Array<{ localTime: string; tem: number | null }>, width: number, height: number) {
  const valid = points
    .map((point, index) => ({ ...point, index }))
    .filter((point): point is { localTime: string; tem: number; index: number } => typeof point.tem === 'number' && Number.isFinite(point.tem))

  if (!valid.length) {
    return {
      linePath: '',
      areaPath: '',
      positions: [] as Array<{ x: number; y: number; time: string; tem: number; index: number }>,
    }
  }

  const values = valid.map((point) => point.tem)
  const min = Math.min(...values)
  const max = Math.max(...values)
  const range = Math.max(max - min, 1)
  const innerWidth = width - 28
  const innerHeight = height - 28

  const positions = valid.map((point, order) => {
    const x = 14 + (valid.length === 1 ? innerWidth / 2 : (order / (valid.length - 1)) * innerWidth)
    const y = 14 + innerHeight - ((point.tem - min) / range) * innerHeight
    return {
      x,
      y,
      time: point.localTime,
      tem: point.tem,
      index: point.index,
    }
  })

  const linePath = positions
    .map((position, index) => `${index === 0 ? 'M' : 'L'} ${position.x.toFixed(2)} ${position.y.toFixed(2)}`)
    .join(' ')
  const areaPath = `${linePath} L ${positions[positions.length - 1].x.toFixed(2)} ${(height - 14).toFixed(2)} L ${positions[0].x.toFixed(2)} ${(height - 14).toFixed(2)} Z`

  return { linePath, areaPath, positions }
}

function getGeovisChartWidth(pointCount: number) {
  if (pointCount <= 1) return 500
  return Math.max(500, 24 + (pointCount - 1) * 72)
}

type MetarChartPoint = {
  observed_at_utc: string
  temp_c: number | null
}

type TomorrowChartPoint = {
  time: string
  temperature: number | null
}

type NwpChartPoint = {
  time: string
  temperature_2m: number | null
}

type TemperatureSeriesInput = {
  key: string
  label: string
  color: string
  strokeDasharray?: string
  strokeWidth?: number
  points: Array<{
    timeKey: string | null
    label: string
    value: number | null
  }>
}

function formatLocalPartsInTimeZone(isoString: string, timeZone: string) {
  const date = new Date(isoString)
  if (Number.isNaN(date.getTime())) return null
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date)
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '00'
  const hour = get('hour') === '24' ? '00' : get('hour')
  return {
    key: `${get('year')}-${get('month')}-${get('day')}T${hour}:${get('minute')}`,
    label: `${hour}:${get('minute')}`,
  }
}

function normalizeLocalTimeKey(value: string) {
  const match = value.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/)
  if (!match) return null
  return {
    key: `${match[1]}T${match[2]}:${match[3]}`,
    label: `${match[2]}:${match[3]}`,
  }
}

function buildTemperatureSeries(
  metarPoints: MetarChartPoint[],
  tomorrowPoints: TomorrowChartPoint[],
  nwpModels: Array<{ modelKey: string; modelLabel: string; hourly: NwpChartPoint[] }>,
  timeZone: string,
) {
  const nwpStyleByKey: Record<string, Pick<TemperatureSeriesInput, 'color' | 'strokeDasharray' | 'strokeWidth'>> = {
    ecmwf_ifs: { color: '#0f766e', strokeWidth: 2.5 },
    dwd_icon: { color: '#7c3aed', strokeWidth: 2.5 },
  }

  return [
    {
      key: 'metar',
      label: 'METAR',
      color: '#f97316',
      strokeWidth: 3,
      points: metarPoints.map((point) => {
        const local = formatLocalPartsInTimeZone(point.observed_at_utc, timeZone)
        return {
          timeKey: local?.key ?? null,
          label: local?.label ?? '--',
          value: point.temp_c,
        }
      }),
    },
    {
      key: 'tomorrow',
      label: 'Tomorrow.io',
      color: '#2563eb',
      strokeDasharray: '6 5',
      strokeWidth: 2.5,
      points: tomorrowPoints.map((point) => {
        const local = formatLocalPartsInTimeZone(point.time, timeZone)
        return {
          timeKey: local?.key ?? null,
          label: local?.label ?? '--',
          value: point.temperature,
        }
      }),
    },
    ...nwpModels.map((model) => {
      const style = nwpStyleByKey[model.modelKey] ?? { color: '#64748b', strokeDasharray: '4 4', strokeWidth: 2 }
      return {
        key: model.modelKey,
        label: model.modelLabel,
        ...style,
        points: model.hourly.map((point) => {
          const local = normalizeLocalTimeKey(point.time)
          return {
            timeKey: local?.key ?? null,
            label: local?.label ?? '--',
            value: point.temperature_2m,
          }
        }),
      }
    }),
  ] satisfies TemperatureSeriesInput[]
}

function getTemperatureBlendChart(
  seriesInputs: TemperatureSeriesInput[],
  width: number,
  height: number,
) {
  const series = seriesInputs.map((input) => ({
    ...input,
    points: input.points.filter(
      (point): point is { timeKey: string; label: string; value: number } =>
        Boolean(point.timeKey) && typeof point.value === 'number' && Number.isFinite(point.value),
    ),
  }))
  const visibleSeries = series.filter((item) => item.points.length)
  const allValues = visibleSeries.flatMap((item) => item.points.map((point) => point.value))
  const orderedTimes = Array.from(new Set(visibleSeries.flatMap((item) => item.points.map((point) => point.timeKey)))).sort()

  const emptyState = {
    series: [] as Array<
      TemperatureSeriesInput & {
        path: string
        positions: Array<{ x: number; y: number; label: string; value: number; isPeak: boolean }>
      }
    >,
    xPositions: [] as Array<{ x: number; label: string }>,
  }

  if (!allValues.length || !orderedTimes.length) return emptyState

  const min = Math.min(...allValues)
  const max = Math.max(...allValues)
  const range = Math.max(max - min, 1)
  const innerWidth = width - 28
  const innerHeight = height - 40
  const pointCount = orderedTimes.length
  const xPositions = orderedTimes.map((timeKey, index) => {
    const x = 14 + (pointCount === 1 ? innerWidth / 2 : (index / (pointCount - 1)) * innerWidth)
    return {
      x,
      label: timeKey.slice(11, 16),
    }
  })
  const xByTime = new Map(orderedTimes.map((timeKey, index) => [timeKey, xPositions[index]?.x ?? 14]))

  return {
    series: visibleSeries.map((item) => {
      const peakValue = Math.max(...item.points.map((point) => point.value))
      const positions = item.points.map((point) => {
        const x = xByTime.get(point.timeKey) ?? 14
        const y = 20 + innerHeight - ((point.value - min) / range) * innerHeight
        return {
          x,
          y,
          value: point.value,
          label: point.label,
          isPeak: point.value === peakValue,
        }
      })
      const path = positions
        .map((position, index) => `${index === 0 ? 'M' : 'L'} ${position.x.toFixed(2)} ${position.y.toFixed(2)}`)
        .join(' ')

      return {
        ...item,
        path,
        positions,
      }
    }),
    xPositions,
  }
}

function getForecastLabelPosition(
  position: { y: number },
  index: number,
  seriesIndex: number,
  height: number,
) {
  const offset = seriesIndex % 2 === 0 ? -14 : 18
  const stagger = index % 2 === 0 ? 0 : seriesIndex * 3
  return Math.min(Math.max(position.y + offset + stagger, 18), height - 18)
}

function getSeriesDotRadius(seriesKey: string) {
  return seriesKey === 'metar' ? 4.5 : 3.25
}

function getSeriesLabelDigits(seriesKey: string) {
  return seriesKey === 'metar' ? 0 : 1
}

function shouldShowSeriesLabel(seriesKey: string, position: { isPeak: boolean }, index: number, total: number) {
  if (seriesKey === 'metar') return true
  if (!total) return false
  return position.isPeak || index === 0 || index === total - 1
}

function getMetarChartWidth(pointCount: number) {
  if (pointCount <= 1) return 420
  return Math.max(420, 24 + (pointCount - 1) * 64)
}

const CITY_GRADE_MAP: Record<string, 'A' | 'B' | 'C'> = {
  NZWN: 'B',
  RKSI: 'B',
  RJTT: 'B',
  RKPK: 'B',
  ZBAA: 'B',
  ZUUU: 'C',
  ZUCK: 'C',
  ZSPD: 'B',
  ZGSZ: 'B',
  RCSS: 'B',
  ZHHH: 'B',
  VHHH: 'B',
  WSSS: 'C',
  WMKK: 'C',
  WIHH: 'C',
  VILK: 'C',
  UUWW: 'A',
  LTAC: 'A',
  LTFM: 'B',
  OEJN: 'A',
  LLBG: 'B',
  EFHK: 'A',
  FACT: 'B',
  EPWA: 'A',
  LFPG: 'A',
  LIMC: 'A',
  EDDM: 'A',
  LEMD: 'A',
  EHAM: 'B',
  DNMM: 'C',
  EGLC: 'B',
  SAEZ: 'A',
  SBGR: 'C',
  CYYZ: 'B',
  KLGA: 'B',
  KMIA: 'C',
  MPMG: 'C',
  KATL: 'B',
  KORD: 'B',
  KAUS: 'B',
  KDAL: 'B',
  KHOU: 'B',
  MMMX: 'C',
  KBKF: 'B',
  KLAX: 'B',
  KSFO: 'B',
  KSEA: 'B',
}

const CITY_GRADE_REASON_MAP: Record<string, { summary: string; watch: string }> = {
  NZWN: {
    summary: '温带海洋性气候。库克海峡“风城”，狂风导致热量极难堆积，气流极其破碎。',
    watch: '极其罕见的微风晴天，或稳定的北向暖平流输入。',
  },
  RKSI: {
    summary: '温带季风气候。仁川机场位于人工岛，四面环水，海风效应是压制气温的核心变量。',
    watch: '秋冬季节强冷/暖平流主导，气压梯度风强劲，完全覆盖海风效应。',
  },
  RJTT: {
    summary: '亚热带季风气候。羽田机场填海造陆，东京湾的海风突变极易截断升温曲线。',
    watch: '盛夏猛烈的太平洋高压下沉气流控制，或冬季强西北季风天。',
  },
  RKPK: {
    summary: '亚热带季风沿海。受朝鲜海峡海陆热力性质差异影响，午后海风准时切断热量。',
    watch: '受强烈的大陆气团控制，全天吹稳定的偏北风。',
  },
  ZBAA: {
    summary: '温带季风气候。春季沙尘削弱辐射，夏季西北山区雷暴极易在午后下山砸中机场跑道。',
    watch: '相对湿度极低 (<30%)，西风/西北风带来轻微下沉增温（焚风效应）。',
  },
  ZUUU: {
    summary: '亚热带季风气候（盆地）。常年多云寡照，高层厚云 (OVC) 的微小缝隙透出阳光，就能导致百叶箱气温暴涨，这种光斑的移动轨迹极难量化预测。',
    watch: '夏季罕见的连续多日受下沉气流控制的万里无云“烧烤天”。',
  },
  ZUCK: {
    summary: '亚热带季风气候（盆地/山地）。“火炉”叠加极端湿度，夏季午后热雷雨盲盒频发，且山区地形极易触发局地涡流，变量极多。',
    watch: '副高极度强盛且核心区完全覆盖四川盆地，掐断所有雷暴生成条件。',
  },
  ZSPD: {
    summary: '亚热带季风气候。浦东机场直接靠海，海风一进场温度上限直接被锁死。',
    watch: '出梅后的盛夏，副高核心区死死扣住，刮偏西/西南陆风。',
  },
  ZGSZ: {
    summary: '亚热带季风沿海。高湿热，午后热雷雨和海风交织是破坏 Tmax 的主要因素。',
    watch: '副热带高压极度强盛（强大下沉气流），完全抑制对流云与海风发展。',
  },
  RCSS: {
    summary: '亚热带季风盆地。松山机场受淡水河谷海风倒灌及盆地午后热对流双重威胁。',
    watch: '强烈的下沉气流（如台风外围环流），无云且极度干热。',
  },
  ZHHH: {
    summary: '亚热带季风气候。夏季高温高湿，江汉平原地形下，午后极易爆出热对流积雨云打断升温。',
    watch: '出梅后长期伏旱期，副高死锁，无任何高空冷涡系统干扰。',
  },
  VHHH: {
    summary: '亚热带季风气候。赤鱲角填海机场，海陆风切换与高频的热带对流云团相互交织。',
    watch: '台风逼近前的外围下沉气流控制，极度干热且无风。',
  },
  WSSS: {
    summary: '赤道多雨气候。每天午后几乎都有热对流积雨云 (CB) 在机场附近生成，毫无时间规律可言。',
    watch: '遭遇异常的大范围干旱期（如强厄尔尼诺引发），否则极难升档。',
  },
  WMKK: {
    summary: '赤道热带雨林气候。雷暴 (TSRA) 发生率位居全球前列，暴雨瞬间摧毁升温曲线。',
    watch: '极端异常的大尺度天气背景下，连续无对流的干旱日。',
  },
  WIHH: {
    summary: '赤道多雨气候。强对流、城市热岛与爪哇海海风多方交锋，局地微气象如同难以预测的混沌系统。',
    watch: '异常干旱期且东南信风极度强盛稳定。',
  },
  VILK: {
    summary: '热带季风气候。旱季末期极端高温，但极易受沙尘蔽日、热雷暴及季风槽云系极其随机的干扰，导致气温意外跌落。',
    watch: '毫无任何云层或高空沙尘遮挡的纯净烈日天。',
  },
  UUWW: {
    summary: '温带大陆性气候。夏季日照极长，受阻塞高压控制时气温攀升极为标准。',
    watch: '受深厚高压脊控制，雷达显示无午后热对流迹象。',
  },
  LTAC: {
    summary: '半干旱高原气候。内陆高海拔，水汽极少，纯靠日照加热地表，升温线性。',
    watch: '无高空槽过境，风速平稳。',
  },
  LTFM: {
    summary: '地中海过渡气候。新机场紧贴黑海，极易受黑海海雾、海风及北方冷平流突袭。',
    watch: '吹强盛的偏南风（陆风），且黑海无低云。',
  },
  OEJN: {
    summary: '热带沙漠气候。极端干燥，完全由太阳短波辐射主导升温，几乎无水汽干扰热力学曲线。',
    watch: '无沙尘暴 (BLDU)，纯晴天 (SKC)（闭眼 A 档）。',
  },
  LLBG: {
    summary: '地中海沿岸。典型的沿海沙地，地中海海风每天下午准时切断升温。',
    watch: '出现“哈马辛风”（Khamaseen，东部沙漠吹来的干热风，稳升 A 档）。',
  },
  EFHK: {
    summary: '寒带海洋性。纬度高，受高压控制时天气系统移动极慢，辐射升温曲线极度平滑。',
    watch: '晴朗或均匀的高云覆盖，且无锋面逼近。',
  },
  FACT: {
    summary: '地中海气候。桌山地形导致的“开普医生”（强劲东南风）和局地涡流让升温充满变数。',
    watch: '无风或微弱偏北风的晴天，高空无云层干扰。',
  },
  EPWA: {
    summary: '温带大陆性气候。地形平坦，温差适中，天气系统稳定时升温极平稳。',
    watch: '无锋面逼近的稳定晴天或少云天气。',
  },
  LFPG: {
    summary: '温带海洋性向大陆性过渡。地处内陆平原，少有突发性强对流，气团性质均一稳定。',
    watch: '11:00 METAR 温度符合预期曲线，全天无大风。',
  },
  LIMC: {
    summary: '地中海气候（波河平原内陆）。夏季炎热且风速通常极小，热量容易稳定堆积。',
    watch: '卫星图确认阿尔卑斯山区无雷暴云团向南移动侵扰。',
  },
  EDDM: {
    summary: '温带大陆性气候。远离海岸线，辐射升温规律极强，气团稳定。',
    watch: '无逆温层破坏，早晨无雾。',
  },
  LEMD: {
    summary: '地中海内陆。夏季干热，云量极少，无海陆锋面干扰，典型的太阳辐射主导升温。',
    watch: '夏季无云的晴天，风速极低（闭眼 A 档）。',
  },
  EHAM: {
    summary: '温带海洋性气候。地势低洼靠海，受海风和北海低云快速移动的深刻影响。',
    watch: '风向稳定为偏东/东南风（纯陆风），且全天无云。',
  },
  DNMM: {
    summary: '热带干湿季气候。几内亚湾的湿气与内陆随机生成的飑线（Squall lines）随时突袭，破坏力极大。',
    watch: '处于哈马坦风（Harmattan，撒哈拉干热风）强盛期的纯旱季。',
  },
  EGLC: {
    summary: '温带海洋性气候。云量变化极其频繁，一块碎云遮蔽太阳 10-20 分钟即可压制当天的 Tmax 峰值。',
    watch: '极其罕见的夏季高压脊控制，全天 CAVOK (无云且能见度极好)。',
  },
  SAEZ: {
    summary: '亚热带季风性湿润气候。潘帕斯草原地形平坦开阔，无局地海陆风突变干扰。',
    watch: '无潘佩罗冷锋（Pampero wind）过境的晴天。',
  },
  SBGR: {
    summary: '亚热带高原气候。夏季午后雷阵雨（Pancadas de chuva）不仅频繁，且生成位置随机性极高。',
    watch: '冬季干季受强冷空气扫过后的干冷大陆高压控制。',
  },
  CYYZ: {
    summary: '温带大陆性气候。春夏秋三季，安大略湖的湖风是打断升温的最大杀手。',
    watch: '强烈的偏北/西北风阻止湖风向内陆推进。',
  },
  KLGA: {
    summary: '温带海洋性气候。拉瓜迪亚机场靠水，面临海风锋面日内突袭切断最高温的风险。',
    watch: '深厚高压系统控制，风向持续保持为西北陆风。',
  },
  KMIA: {
    summary: '热带季风气候。夏季每日下午 2-4 点雷雨盲盒，最高温完全取决于暴雨是 13:30 砸下来还是 14:30 砸下来。',
    watch: '冬季少雨期，受大陆干冷气团控制时（勉强升 B 档）。',
  },
  MPMG: {
    summary: '热带雨林/季风气候。极端高湿，午后强热带对流如同家常便饭，气温波动剧烈且不可控。',
    watch: '极罕见的旱季连续晴好无风日。',
  },
  KATL: {
    summary: '亚热带湿润气候。内陆但绝对湿度极高，典型的“桑拿天”，夏季午后气团雷暴频发。',
    watch: '春秋季受大陆冷高压控制，空气极其干燥的晴天。',
  },
  KORD: {
    summary: '大陆性气候受大湖影响。午后“湖风锋 (Lake Breeze Front)”一旦向内陆推进并覆盖机场，会瞬间打断升温。',
    watch: '强盛的偏南或偏西风（陆风）死死压制湖风登陆。',
  },
  KAUS: {
    summary: '亚热带湿润气候。德州丘陵地带，微地形易触发午后对流，且受海湾湿气影响大。',
    watch: '同达拉斯，需处于完全无水汽输入的干热环境。',
  },
  KDAL: {
    summary: '亚热带湿润气候。平原加热快，但易受墨西哥湾水汽北上引发的干线（Dryline）雷暴打断。',
    watch: '受干冷气团完全控制，无水汽输入的高压天。',
  },
  KHOU: {
    summary: '亚热带湿润气候。靠近墨西哥湾，海风锋面与极高湿度的雷暴双重夹击。',
    watch: '冬季强冷锋彻底扫过后的干冷纯净晴天。',
  },
  MMMX: {
    summary: '高原季风气候。海拔超 2200 米，6-9 月午后阵雨是铁律，辐射升温快但降水导致的断崖式下跌也快。',
    watch: '旱季（11月-次年4月）完全无对流干扰的稳定晴天。',
  },
  KBKF: {
    summary: '高海拔半干旱气候。落基山脉背风坡，夏季午后极易出现干雷暴（Virga），雨滴蒸发吸热导致底空气温瞬间骤降。',
    watch: '大气层结极度稳定，雷达显示山区无任何对流单体发展。',
  },
  KLAX: {
    summary: '地中海气候。机场直接贴海，Tmax 的唯一决定因素是“海风几点吹入跑道”。',
    watch: '出现“圣安娜风”（离岸干热陆风，死锁海风，稳升 A 档）。',
  },
  KSFO: {
    summary: '湾区微气象。紧贴水面，早晨平流雾（Marine Layer）彻底消散的时间精确决定当天的有效日照时长。',
    watch: '早间卫星图确认外海及湾区完全无低云/大雾。',
  },
  KSEA: {
    summary: '温带海洋性气候。普吉特海湾微气候，云层厚度变化和局地海风共同决定温度。',
    watch: '夏季太平洋高压脊强势延伸至内陆，连续多日无云。',
  },
}

void CITY_GRADE_REASON_MAP

function getGradeStyles(grade: 'A' | 'B' | 'C') {
  if (grade === 'A') return 'border-emerald-200 bg-emerald-50 text-emerald-700'
  if (grade === 'B') return 'border-amber-200 bg-amber-50 text-amber-700'
  return 'border-rose-200 bg-rose-50 text-rose-700'
}

function getGradeLabel(grade: 'A' | 'B' | 'C') {
  if (grade === 'A') return 'A 档'
  if (grade === 'B') return 'B 档'
  return 'C 档'
}

void getGradeLabel

function renderTitle(city: City): ReactNode {
  const grade = city.airportCode ? CITY_GRADE_MAP[city.airportCode] : undefined

  return (
    <span className="inline-flex items-center gap-2">
      <span>{`${city.nameEn} | ${city.nameCn}`}</span>
      {grade ? (
        <span
          className={`inline-flex h-5 min-w-5 items-center justify-center rounded-full border px-1.5 text-[11px] font-semibold ${getGradeStyles(grade)}`}
        >
          {grade}
        </span>
      ) : null}
    </span>
  )
}

export function WeatherMarketRankingCard({
  city,
  href,
  expanded,
  onToggle,
  onRefresh,
  onLoadTomorrow,
  onToggleTomorrowTracking,
  onLoadGeovis,
  localDate,
  localTime,
  loading = false,
  error,
  tomorrowLoading = false,
  tomorrowError,
  tomorrowData,
  tomorrowTracked = false,
  tomorrowTrackingLoading = false,
  tomorrowTrackedCity,
  tomorrowHistory = [],
  geovisLoading = false,
  geovisError,
  geovisData,
  metarLoading = false,
  metarError,
  metarRows,
  nwpData,
  topMarkets,
  details,
}: WeatherMarketRankingCardProps) {
  const [metarExpanded, setMetarExpanded] = useState(false)
  const hasMoreMetarRows = (metarRows?.length ?? 0) > 3
  const visibleMetarRows = metarExpanded ? metarRows ?? [] : (metarRows ?? []).slice(0, 3)
  const metarChartRows = [...(metarRows ?? [])].reverse().map((row) => ({
    observed_at_utc: row.observed_at_utc,
    temp_c: row.temp_c,
  }))
  const tomorrowChartRows = (tomorrowData?.hourlyRows ?? []).map((row) => ({
    time: row.time,
    temperature: row.temperature,
  }))
  const nwpChartModels = (nwpData?.models ?? [])
    .filter((model) => model.modelKey === 'ecmwf_ifs' || model.modelKey === 'dwd_icon')
    .map((model) => ({
      modelKey: model.modelKey,
      modelLabel: model.modelLabel,
      hourly: model.hourly,
    }))
  const temperatureSeries = buildTemperatureSeries(metarChartRows, tomorrowChartRows, nwpChartModels, city.timezone)
  const blendedPointCount = new Set([
    ...temperatureSeries.flatMap((series) => series.points.map((point) => point.timeKey).filter(Boolean)),
  ]).size
  const metarChartWidth = getMetarChartWidth(blendedPointCount)
  const metarChart = getTemperatureBlendChart(temperatureSeries, metarChartWidth, 208)

  useEffect(() => {
    setMetarExpanded(false)
  }, [city.id, metarRows?.length])

  return (
    <WeatherCardShell
      expanded={expanded}
      onToggle={onToggle}
      href={href}
      title={renderTitle(city)}
      subtitle={`${city.airportCode || '--'} | ${localDate || '--'}`}
      localTime={localTime}
      headerClassName="bg-[linear-gradient(120deg,rgba(13,148,136,0.08),rgba(14,165,233,0.04),rgba(15,23,42,0.02))]"
      accentClassName="hover:text-teal-600"
      actions={
        <div className="flex items-center gap-2">
          {isShanghaiTimeZone(city) ? (
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation()
                onLoadGeovis?.()
              }}
              className="rounded-full border border-slate-200 bg-white/90 p-2 text-slate-500 transition-all hover:border-teal-200 hover:text-teal-600"
              aria-label={`Request GEOVIS data for ${city.nameEn}`}
              title="请求 GEOVIS 全国城市逐小时预报"
            >
              <MapPin className={`h-4 w-4 ${geovisLoading ? 'animate-pulse' : ''}`} />
            </button>
          ) : null}
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation()
              onLoadTomorrow?.()
            }}
            className="rounded-full border border-slate-200 bg-white/90 p-2 text-slate-500 transition-all hover:border-sky-200 hover:text-sky-600"
            aria-label={`Load Tomorrow.io forecast for ${city.nameEn}`}
          >
            <CloudSun className={`h-4 w-4 ${tomorrowLoading ? 'animate-pulse' : ''}`} />
          </button>
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation()
              onToggleTomorrowTracking?.()
            }}
            className={`rounded-full border p-2 transition-all ${
              tomorrowTracked
                ? 'border-sky-200 bg-sky-50 text-sky-700 hover:border-sky-300'
                : 'border-slate-200 bg-white/90 text-slate-500 hover:border-sky-200 hover:text-sky-600'
            }`}
            aria-label={`${tomorrowTracked ? 'Stop tracking' : 'Track'} Tomorrow.io forecast for ${city.nameEn}`}
            title={tomorrowTracked ? '停止追踪 Tomorrow.io' : '追踪 Tomorrow.io'}
          >
            {tomorrowTracked ? (
              <Bell className={`h-4 w-4 ${tomorrowTrackingLoading ? 'animate-pulse' : ''}`} />
            ) : (
              <BellOff className={`h-4 w-4 ${tomorrowTrackingLoading ? 'animate-pulse' : ''}`} />
            )}
          </button>
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation()
              onRefresh?.()
            }}
            className="rounded-full border border-slate-200 bg-white/90 p-2 text-slate-500 transition-all hover:border-teal-200 hover:text-teal-600"
            aria-label={`Refresh ${city.nameEn} market data`}
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      }
    >
      {loading ? (
        <div className="rounded-3xl border border-slate-200 bg-[linear-gradient(135deg,#f8fafc,#eef6ff)] px-5 py-8 text-sm text-slate-500">
          正在刷新这座城市的盘口数据...
        </div>
      ) : error ? (
        <div className="rounded-3xl border border-rose-200 bg-rose-50 px-5 py-7 text-sm text-rose-700">
          {error}
        </div>
      ) : (
        <>
          <div className="grid gap-3 lg:grid-cols-[minmax(0,1.7fr)_minmax(220px,1fr)]">
            <div className="grid gap-2.5">
              {(topMarkets ?? []).map((market) => (
                <div
                  key={market.id}
                  className="relative overflow-hidden rounded-[24px] border border-slate-200 bg-[linear-gradient(145deg,#ffffff,#f8fbff)] px-3.5 py-2.5 shadow-[0_8px_20px_rgba(15,23,42,0.04)]"
                >
                  <div className="absolute inset-x-0 top-0 h-px bg-[linear-gradient(90deg,rgba(13,148,136,0),rgba(13,148,136,0.5),rgba(14,165,233,0))]" />

                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="line-clamp-2 text-base font-semibold tracking-tight text-slate-950">
                        {buildCompactMarketTitle(market)}
                      </div>
                    </div>

                    <a
                      href={market.slug ? `https://polymarket.com/event/${market.slug}` : href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="shrink-0 rounded-2xl border border-slate-200 bg-white/90 p-1.5 text-slate-500 transition-all hover:border-teal-200 hover:text-teal-600"
                    >
                      <ExternalLink className="h-4 w-4" />
                    </a>
                  </div>

                  <div className="mt-2.5">
                    <div className="font-mono text-[1.65rem] font-semibold leading-none tracking-tight text-slate-950">
                      {formatPercent(market.yesPrice)}
                    </div>

                    <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-slate-100">
                      <div
                        className="h-full rounded-full bg-[linear-gradient(90deg,#14b8a6,#0ea5e9)] transition-all duration-500"
                        style={{ width: probabilityWidth(market.yesPrice) }}
                      />
                    </div>
                  </div>
                </div>
              ))}

              {topMarkets?.length ? null : (
                <div className="rounded-[24px] border border-slate-200 bg-[linear-gradient(145deg,#ffffff,#f8fbff)] px-4 py-4 text-sm text-slate-500">
                  当前没有可展示的活跃盘口。
                </div>
              )}
            </div>

            <div className="relative overflow-hidden rounded-[28px] border border-slate-200 bg-[linear-gradient(180deg,#f8fbff,#f4f7fb)] px-4 py-4 shadow-[0_8px_20px_rgba(15,23,42,0.04)]">
              <div className="absolute right-0 top-0 h-20 w-20 rounded-full bg-sky-100/40 blur-2xl" />
              <div className="relative">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                  <MapPin className="h-3.5 w-3.5 text-sky-600" />
                  Tomorrow.io
                </div>

                {!tomorrowData && !tomorrowLoading && !tomorrowError ? (
                  <div className="mt-3 rounded-2xl border border-dashed border-slate-200 bg-white/70 px-3 py-4 text-[13px] text-slate-500">
                    点击上方 `T` 按钮后，请求这个机场今天可能的最高温度。
                  </div>
                ) : null}

                {tomorrowLoading ? (
                  <div className="mt-3 rounded-2xl border border-slate-200 bg-white/80 px-3 py-4 text-[13px] text-slate-500">
                    正在请求 Tomorrow.io 预测...
                  </div>
                ) : null}

                {tomorrowError ? (
                  <div className="mt-3 rounded-2xl border border-rose-200 bg-rose-50 px-3 py-4 text-[13px] text-rose-700">
                    {tomorrowError}
                  </div>
                ) : null}

                {tomorrowData ? (
                  <div className="mt-2.5 grid gap-2">
                    <div className="rounded-2xl border border-white/70 bg-white/85 px-3 py-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="text-[11px] uppercase tracking-[0.24em] text-slate-400">Tracking</div>
                        <span className={`text-[12px] font-medium ${tomorrowTracked ? 'text-sky-700' : 'text-slate-400'}`}>
                          {tomorrowTracked ? '追踪中' : '未追踪'}
                        </span>
                      </div>
                      {tomorrowTracked ? (
                        <div className="mt-1 grid gap-0.5 text-[12px] text-slate-500">
                          <div>最后 {tomorrowTrackedCity?.last_requested_at_utc || '--'}</div>
                          <div>下次 {tomorrowTrackedCity?.next_requested_at_utc || '--'}</div>
                          {tomorrowTrackedCity?.last_error ? (
                            <div className="text-rose-600">{tomorrowTrackedCity.last_error}</div>
                          ) : null}
                        </div>
                      ) : null}
                    </div>

                    <div className="rounded-2xl border border-white/70 bg-white/85 px-3 py-2.5">
                      <div className="text-[11px] uppercase tracking-[0.24em] text-slate-400">Today High</div>
                      <div className="mt-1 font-mono text-lg font-semibold text-slate-900">
                        {formatTemp(tomorrowData.todayHighTempC)}
                      </div>
                    </div>

                    <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50/80 px-3 py-2.5">
                      <div className="text-[11px] uppercase tracking-[0.24em] text-slate-400">Peak Time</div>
                      <div className="mt-1 text-sm font-medium text-slate-900">
                        峰值时间 {tomorrowData.peakTimeLocal || '--'}
                      </div>
                    </div>

                    <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50/80 px-3 py-2">
                      <div className="text-[11px] uppercase tracking-[0.24em] text-slate-400">Peak Hours</div>
                      <div className="mt-2 grid gap-1.5">
                        {tomorrowData.peakHours.slice(0, 3).map((entry) => (
                          <div key={entry.time} className="flex items-center justify-between text-[13px] text-slate-600">
                            <span>{entry.localTime}</span>
                            <span className="font-mono text-slate-900">{formatTemp(entry.temperature)}</span>
                          </div>
                        ))}
                      </div>
                    </div>

                    {tomorrowHistory.length ? (
                      <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50/80 px-3 py-2">
                        <div className="text-[11px] uppercase tracking-[0.24em] text-slate-400">History</div>
                        <div className="mt-2 grid gap-1.5">
                          {tomorrowHistory.slice(0, 5).map((run) => (
                            <div key={run.id} className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 text-[12px] text-slate-600">
                              <span className="truncate">{run.requestedAtLocal}</span>
                              <span className="font-mono text-slate-900">
                                {formatTemp(run.todayHighTempC)}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </div>
          </div>

          <div className="mt-3 rounded-[24px] border border-slate-200 bg-[linear-gradient(180deg,#fafcff,#f5f8fc)] px-4 py-3 shadow-[0_8px_20px_rgba(15,23,42,0.04)]">
            <div className="mb-3 flex items-center justify-between gap-3">
              <div>
                <div className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">METAR</div>
                <div className="mt-1 text-sm font-semibold text-slate-900">Latest airport observations</div>
              </div>

              {hasMoreMetarRows ? (
                <button
                  type="button"
                  onClick={() => setMetarExpanded((value) => !value)}
                  className="rounded-full border border-slate-200 bg-white/90 px-3 py-1.5 text-xs font-medium text-slate-600 transition-colors hover:border-teal-200 hover:text-teal-700"
                >
                  {metarExpanded ? '收起' : `展开全部 (${metarRows?.length ?? 0})`}
                </button>
              ) : null}
            </div>

            {metarLoading ? (
              <div className="rounded-2xl border border-slate-200 bg-white/80 px-3 py-3 text-[13px] text-slate-500">
                正在加载机场报文...
              </div>
            ) : null}

            {metarError ? (
              <div className="rounded-2xl border border-rose-200 bg-rose-50 px-3 py-3 text-[13px] text-rose-700">
                {metarError}
              </div>
            ) : null}

            {!metarLoading && !metarError && !(metarRows?.length) ? (
              <div className="rounded-2xl border border-dashed border-slate-200 bg-white/70 px-3 py-3 text-[13px] text-slate-500">
                暂时没有可展示的机场报文。
              </div>
            ) : null}

            {!metarLoading && !metarError && metarRows?.length ? (
              <div className="mb-3 rounded-2xl border border-white/70 bg-white/90 px-3 py-3">
                {metarChart.xPositions.length ? (
                  <div className="overflow-x-auto pb-2">
                    <div style={{ width: `${metarChartWidth}px` }}>
                      <svg viewBox={`0 0 ${metarChartWidth} 208`} className="h-52 w-full">
                        {metarChart.xPositions.map((position) => (
                          <line
                            key={`metar-grid-${position.label}-${position.x}`}
                            x1={position.x}
                            y1="24"
                            x2={position.x}
                            y2="184"
                            stroke="rgba(148, 163, 184, 0.16)"
                            strokeDasharray="4 6"
                          />
                        ))}

                        {metarChart.series.map((series) =>
                          series.path ? (
                            <path
                              key={`temperature-path-${series.key}`}
                              d={series.path}
                              fill="none"
                              stroke={series.color}
                              strokeWidth={series.strokeWidth ?? 2.5}
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              strokeDasharray={series.strokeDasharray}
                            />
                          ) : null,
                        )}

                        {metarChart.series.map((series, seriesIndex) =>
                          series.positions.map((position, index) => (
                            <g key={`temperature-point-${series.key}-${position.label}-${index}`}>
                              <circle
                                cx={position.x}
                                cy={position.y}
                                r={getSeriesDotRadius(series.key)}
                                fill={series.color}
                                fillOpacity={series.key === 'metar' ? 1 : 0.88}
                              />
                              {shouldShowSeriesLabel(series.key, position, index, series.positions.length) ? (
                                <text
                                  x={position.x}
                                  y={getForecastLabelPosition(position, index, seriesIndex, 208)}
                                  textAnchor="middle"
                                  fontSize="11"
                                  fill={series.color}
                                >
                                  {position.value.toFixed(getSeriesLabelDigits(series.key))}
                                </text>
                              ) : null}
                            </g>
                          )),
                        )}

                      </svg>

                      <div
                        className="mt-1 inline-grid gap-y-2 text-[11px] text-slate-500"
                        style={{
                          width: `${metarChartWidth}px`,
                          gridTemplateColumns: `repeat(${metarChart.xPositions.length}, minmax(56px, 1fr))`,
                        }}
                      >
                        {metarChart.xPositions.map((position, index) => (
                          <div key={`metar-axis-${position.label}-${position.x}`} className="text-center">
                            {index > 0 && metarChart.xPositions[index - 1]?.label === position.label ? '' : position.label}
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="mt-2 flex flex-wrap items-center gap-3 text-[12px] text-slate-500">
                      {metarChart.series.map((series) => (
                        <span key={`temperature-legend-${series.key}`} className="inline-flex items-center gap-1">
                          <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: series.color }} />
                          {series.label}
                        </span>
                      ))}
                    </div>

                  </div>
                ) : null}
              </div>
            ) : null}

            {metarRows?.length ? (
              <div className="overflow-hidden rounded-2xl border border-white/70 bg-white/90">
                {visibleMetarRows.map((row, index) => (
                  <div
                    key={`${row.observed_at_utc}-${row.raw_text}`}
                    className={`${index === visibleMetarRows.length - 1 ? '' : 'border-b border-slate-100'} px-3 py-2`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-[10px] uppercase tracking-[0.18em] text-slate-400">
                        {row.observed_at_local}
                      </div>
                      <div className="flex flex-wrap items-center justify-end gap-2 text-[11px] text-slate-500">
                        <span className="rounded-full bg-slate-50 px-2 py-0.5">Temp {formatMetric(row.temp_c, 0)}°</span>
                      </div>
                    </div>
                    <div className="mt-1 font-mono text-[12px] leading-4 text-slate-800 break-all">
                      {row.raw_text}
                    </div>
                  </div>
                ))}
              </div>
            ) : null}
          </div>

          {isShanghaiTimeZone(city) ? (
            <div className="mt-3 rounded-[24px] border border-slate-200 bg-[linear-gradient(180deg,#f7fbff,#eef6ff)] px-4 py-3 shadow-[0_8px_20px_rgba(15,23,42,0.04)]">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-xs font-semibold uppercase tracking-[0.18em] text-sky-600">GEOVIS China Hourly</div>
                  <div className="mt-1 text-sm font-semibold text-slate-900">
                    当前到 18:00 逐小时预报
                  </div>
                </div>
                <div className="text-right text-[12px] text-slate-500">
                  <div>{geovisData?.rangeLabel || '点击上方 GEOVIS 按钮'}</div>
                  <div className="font-mono">
                    {city.latitude?.toFixed(4) || '--'}, {city.longitude?.toFixed(4) || '--'}
                  </div>
                </div>
              </div>

              {!geovisData && !geovisLoading && !geovisError ? (
                <div className="mt-3 rounded-2xl border border-dashed border-slate-200 bg-white/80 px-3 py-4 text-[13px] text-slate-500">
                  点击上方 `GEOVIS` 按钮后，请求经纬度版逐小时预报，并展示当前到 18:00 的天气、温度和风场。
                </div>
              ) : null}

              {geovisLoading ? (
                <div className="mt-3 rounded-2xl border border-slate-200 bg-white/85 px-3 py-4 text-[13px] text-slate-500">
                  正在请求 GEOVIS 逐小时预报...
                </div>
              ) : null}

              {geovisError ? (
                <div className="mt-3 rounded-2xl border border-rose-200 bg-rose-50 px-3 py-4 text-[13px] text-rose-700">
                  {geovisError}
                </div>
              ) : null}

              {geovisData ? (
                <>
                  <div className="mt-3 flex flex-wrap items-center gap-2 text-[12px] text-slate-500">
                    <span className="rounded-full bg-white/85 px-2.5 py-1">范围 {geovisData.rangeLabel}</span>
                    <span className="rounded-full bg-white/85 px-2.5 py-1">更新 {geovisData.requestTime || '--'}</span>
                    <span className="rounded-full bg-white/85 px-2.5 py-1">{geovisData.airportCode || city.airportCode || city.nameEn}</span>
                  </div>

                  {geovisData.rows.length ? (
                    <div className="mt-3">
                      {(() => {
                        const chartWidth = getGeovisChartWidth(geovisData.rows.length)
                        const chartHeight = 180
                        const chart = getGeovisChart(geovisData.rows, chartWidth, chartHeight)
                        const latestRow = geovisData.rows[0] ?? null
                        const peakRow = geovisData.rows.reduce<(typeof geovisData.rows)[number] | null>((best, row) => {
                          if (row.tem === null || row.tem === undefined) return best
                          if (!best || (best.tem ?? -999) < row.tem) return row
                          return best
                        }, null)

                        return (
                          <>
                            <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
                              <div>
                                <div className="flex flex-wrap items-center gap-2">
                                  <div className="text-lg font-semibold text-slate-950">GEOVIS 逐小时曲线</div>
                                  <span className="rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-xs font-medium text-sky-700">
                                    当前至 18:00
                                  </span>
                                </div>
                                <div className="mt-1 text-sm text-slate-500">经纬度点位温度走势与天气变化</div>
                              </div>

                              <div className="grid grid-cols-3 gap-2">
                                <div className="rounded-2xl bg-white/80 px-3 py-2">
                                  <div className="text-[11px] uppercase tracking-[0.18em] text-slate-400">Now</div>
                                  <div className="mt-1 font-mono text-sm font-semibold text-slate-900">
                                    {formatTemp(latestRow?.tem)}
                                  </div>
                                </div>
                                <div className="rounded-2xl bg-white/80 px-3 py-2">
                                  <div className="text-[11px] uppercase tracking-[0.18em] text-slate-400">Max</div>
                                  <div className="mt-1 font-mono text-sm font-semibold text-slate-900">
                                    {formatTemp(peakRow?.tem)}
                                  </div>
                                </div>
                                <div className="rounded-2xl bg-white/80 px-3 py-2">
                                  <div className="text-[11px] uppercase tracking-[0.18em] text-slate-400">Peak</div>
                                  <div className="mt-1 font-mono text-sm font-semibold text-slate-900">
                                    {peakRow?.localTime || '--'}
                                  </div>
                                </div>
                              </div>
                            </div>

                            <div className="mt-4 rounded-[20px] border border-white/80 bg-white/85 px-3 py-3">
                              <div className="overflow-x-auto pb-2">
                                <div style={{ width: `${chartWidth}px` }}>
                                  <svg viewBox={`0 0 ${chartWidth} ${chartHeight}`} className="h-44 w-full">
                                    <defs>
                                      <linearGradient id={`geovis-fill-${city.id}`} x1="0" y1="0" x2="0" y2="1">
                                        <stop offset="0%" stopColor="rgba(14,165,233,0.28)" />
                                        <stop offset="100%" stopColor="rgba(14,165,233,0.02)" />
                                      </linearGradient>
                                    </defs>

                                    {chart.areaPath ? <path d={chart.areaPath} fill={`url(#geovis-fill-${city.id})`} /> : null}

                                    {chart.positions.map((position) => (
                                      <line
                                        key={`${city.id}-${position.time}-grid`}
                                        x1={position.x}
                                        y1="16"
                                        x2={position.x}
                                        y2="168"
                                        stroke="rgba(148, 163, 184, 0.14)"
                                        strokeDasharray="4 6"
                                      />
                                    ))}

                                    {chart.linePath ? (
                                      <path
                                        d={chart.linePath}
                                        fill="none"
                                        stroke="#0ea5e9"
                                        strokeWidth="4"
                                        strokeLinecap="round"
                                        strokeLinejoin="round"
                                      />
                                    ) : null}

                                    {chart.positions.map((position) => (
                                      <g key={`${city.id}-${position.time}-${position.index}`}>
                                        <circle cx={position.x} cy={position.y} r="5" fill="#0ea5e9" />
                                        <circle cx={position.x} cy={position.y} r="2.5" fill="white" />
                                        <text
                                          x={position.x}
                                          y={Math.max(position.y - 12, 16)}
                                          textAnchor="middle"
                                          fontSize="11"
                                          fill="#0f172a"
                                        >
                                          {formatMetric(position.tem)}
                                        </text>
                                      </g>
                                    ))}
                                  </svg>

                                  <div
                                    className="mt-1 inline-grid gap-y-2 text-[11px] text-slate-500"
                                    style={{
                                      width: `${chartWidth}px`,
                                      gridTemplateColumns: `repeat(${chart.positions.length}, minmax(64px, 1fr))`,
                                    }}
                                  >
                                    {chart.positions.map((position) => (
                                      <div key={`${city.id}-${position.time}-axis`} className="text-center">
                                        {position.time}
                                      </div>
                                    ))}
                                  </div>
                                </div>
                              </div>
                            </div>

                            <div className="mt-3 grid gap-2">
                              {geovisData.rows.map((row) => (
                                  <div key={`${city.id}-${row.time ?? row.localTime}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
                                    <span className="font-mono font-medium text-slate-700">{row.localTime}</span>
                                    <span className="font-medium text-slate-900">{row.wp || '--'}</span>
                                    <span>温度 <span className="font-medium text-slate-700">{formatTemp(row.tem)}</span></span>
                                    <span>风速 <span className="font-medium text-slate-700">{row.ws ?? '--'}{row.ws_desc ? `（${row.ws_desc}）` : ''}</span></span>
                                    <span>风向 <span className="font-medium text-slate-700">{row.wd ?? '--'}{row.wd_desc ? `（${row.wd_desc}）` : ''}</span></span>
                                  </div>
                                ))}
                            </div>
                          </>
                        )
                      })()}
                    </div>
                  ) : (
                    <div className="mt-3 rounded-2xl border border-dashed border-slate-200 bg-white/80 px-3 py-4 text-[13px] text-slate-500">
                      当前本地时间已经超过 18:00，或者今天 18:00 前没有可展示的小时数据。
                    </div>
                  )}
                </>
              ) : null}
            </div>
          ) : null}
        </>
      )}

      {details}
    </WeatherCardShell>
  )
}
