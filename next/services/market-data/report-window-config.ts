import type { City } from '@/app/weatherlist/types'

export type CitySignalWindowRule = {
  template: string
  reportMinutes: number[]
  signalStartBeforeReportMinutes: number
  signalEndAfterReportMinutes: number
}

export type CitySignalWindowState = {
  active: boolean
  airportCode: string | null
  template: string
  reportMinutes: number[]
  activeReportMinute: number | null
  signalStartBeforeReportMinutes: number
  signalEndAfterReportMinutes: number
  windowLabel: string
  windowRangesLabel: string
}

export const REPORT_WINDOW_RULES = {
  M00_M30: { template: 'M00_M30', reportMinutes: [0, 30], signalStartBeforeReportMinutes: 10, signalEndAfterReportMinutes: 3 },
  M00_ONLY: { template: 'M00_ONLY', reportMinutes: [0], signalStartBeforeReportMinutes: 10, signalEndAfterReportMinutes: 3 },
  M20_M50: { template: 'M20_M50', reportMinutes: [20, 50], signalStartBeforeReportMinutes: 10, signalEndAfterReportMinutes: 3 },
  M25_M55: { template: 'M25_M55', reportMinutes: [25, 55], signalStartBeforeReportMinutes: 10, signalEndAfterReportMinutes: 3 },
  US_51_53: { template: 'US_51_53', reportMinutes: [53], signalStartBeforeReportMinutes: 10, signalEndAfterReportMinutes: 3 },
  US_56_58: { template: 'US_56_58', reportMinutes: [58], signalStartBeforeReportMinutes: 10, signalEndAfterReportMinutes: 3 },
  MEX_FUZZY: { template: 'MEX_FUZZY', reportMinutes: [40, 55], signalStartBeforeReportMinutes: 10, signalEndAfterReportMinutes: 3 },
} satisfies Record<string, CitySignalWindowRule>

export const REPORT_WINDOW_BY_ICAO: Record<string, CitySignalWindowRule> = {
  NZWN: REPORT_WINDOW_RULES.M00_M30,
  RKSI: REPORT_WINDOW_RULES.M00_M30,
  RJTT: REPORT_WINDOW_RULES.M00_M30,
  ZBAA: REPORT_WINDOW_RULES.M00_M30,
  ZSPD: REPORT_WINDOW_RULES.M00_M30,
  RCSS: REPORT_WINDOW_RULES.M00_M30,
  VHHH: REPORT_WINDOW_RULES.M00_M30,
  WSSS: REPORT_WINDOW_RULES.M00_M30,
  WMKK: REPORT_WINDOW_RULES.M00_M30,
  VILK: REPORT_WINDOW_RULES.M00_M30,
  UUWW: REPORT_WINDOW_RULES.M00_M30,
  EPWA: REPORT_WINDOW_RULES.M00_M30,
  LFPB: REPORT_WINDOW_RULES.M00_M30,
  LEMD: REPORT_WINDOW_RULES.M00_M30,
  ZGGG: REPORT_WINDOW_RULES.M00_M30,
  OPKC: REPORT_WINDOW_RULES.M00_M30,
  RKPK: REPORT_WINDOW_RULES.M00_ONLY,
  ZUUU: REPORT_WINDOW_RULES.M00_ONLY,
  ZUCK: REPORT_WINDOW_RULES.M00_ONLY,
  ZGSZ: REPORT_WINDOW_RULES.M00_ONLY,
  ZHHH: REPORT_WINDOW_RULES.M00_ONLY,
  ZSJN: REPORT_WINDOW_RULES.M00_ONLY,
  ZHCC: REPORT_WINDOW_RULES.M00_ONLY,
  OEJN: REPORT_WINDOW_RULES.M00_ONLY,
  FACT: REPORT_WINDOW_RULES.M00_ONLY,
  SAEZ: REPORT_WINDOW_RULES.M00_ONLY,
  SBGR: REPORT_WINDOW_RULES.M00_ONLY,
  CYYZ: REPORT_WINDOW_RULES.M00_ONLY,
  MPMG: REPORT_WINDOW_RULES.M00_ONLY,
  ZSQD: REPORT_WINDOW_RULES.M00_ONLY,
  RPLL: REPORT_WINDOW_RULES.M00_ONLY,
  LTAC: REPORT_WINDOW_RULES.M20_M50,
  LTFM: REPORT_WINDOW_RULES.M20_M50,
  LLBG: REPORT_WINDOW_RULES.M20_M50,
  EFHK: REPORT_WINDOW_RULES.M20_M50,
  LIMC: REPORT_WINDOW_RULES.M20_M50,
  EDDM: REPORT_WINDOW_RULES.M20_M50,
  EGLC: REPORT_WINDOW_RULES.M20_M50,
  EHAM: REPORT_WINDOW_RULES.M25_M55,
  KLGA: { ...REPORT_WINDOW_RULES.US_51_53, reportMinutes: [51] },
  KORD: { ...REPORT_WINDOW_RULES.US_51_53, reportMinutes: [51] },
  KATL: { ...REPORT_WINDOW_RULES.US_51_53, reportMinutes: [52] },
  KMIA: REPORT_WINDOW_RULES.US_51_53,
  KAUS: REPORT_WINDOW_RULES.US_51_53,
  KDAL: REPORT_WINDOW_RULES.US_51_53,
  KHOU: REPORT_WINDOW_RULES.US_51_53,
  KLAX: REPORT_WINDOW_RULES.US_51_53,
  KSEA: REPORT_WINDOW_RULES.US_51_53,
  KSFO: { ...REPORT_WINDOW_RULES.US_56_58, reportMinutes: [56] },
  KBKF: REPORT_WINDOW_RULES.US_56_58,
  MMMX: REPORT_WINDOW_RULES.MEX_FUZZY,
}

function formatReportMinute(minute: number) {
  return `HH:${String(minute).padStart(2, '0')}`
}

function formatWindowMinute(minute: number, wrapsNextHour: boolean) {
  return `${wrapsNextHour ? '次' : ''}HH:${String(minute).padStart(2, '0')}`
}

function reportWindowLabel(rule: CitySignalWindowRule) {
  return `${rule.reportMinutes.map(formatReportMinute).join('/')} 前${rule.signalStartBeforeReportMinutes}后${rule.signalEndAfterReportMinutes}`
}

export function reportWindowRangesLabel(rule: CitySignalWindowRule) {
  return rule.reportMinutes
    .map((reportMinute) => {
      const rawStart = reportMinute - rule.signalStartBeforeReportMinutes
      const rawEnd = reportMinute + rule.signalEndAfterReportMinutes
      const start = (rawStart + 60) % 60
      const end = rawEnd % 60
      const startWrapsPreviousHour = rawStart < 0
      const endWrapsNextHour = rawEnd >= 60
      return `${formatWindowMinute(start, false)}-${formatWindowMinute(end, endWrapsNextHour || startWrapsPreviousHour)}`
    })
    .join(' / ')
}

function minuteInReportWindow(minuteOfHour: number, reportMinute: number, startBefore: number, endAfter: number) {
  const start = reportMinute - startBefore
  const end = reportMinute + endAfter
  if (start < 0) return minuteOfHour >= 60 + start || minuteOfHour <= end
  if (end >= 60) return minuteOfHour >= start || minuteOfHour <= end - 60
  return minuteOfHour >= start && minuteOfHour <= end
}

export function citySignalWindowState(city: City, date = new Date()): CitySignalWindowState {
  const airportCode = city.airportCode?.toUpperCase()
  const rule = airportCode ? REPORT_WINDOW_BY_ICAO[airportCode] : undefined
  if (!rule) {
    return {
      active: false,
      airportCode: airportCode ?? null,
      template: 'UNMAPPED',
      reportMinutes: [],
      activeReportMinute: null,
      signalStartBeforeReportMinutes: 0,
      signalEndAfterReportMinutes: 0,
      windowLabel: '未配置',
      windowRangesLabel: '未配置',
    }
  }
  const minuteOfHour = date.getUTCMinutes() + date.getUTCSeconds() / 60
  const activeReportMinute =
    rule.reportMinutes.find((reportMinute) =>
      minuteInReportWindow(minuteOfHour, reportMinute, rule.signalStartBeforeReportMinutes, rule.signalEndAfterReportMinutes),
    ) ?? null
  return {
    active: activeReportMinute != null,
    airportCode: airportCode ?? null,
    template: rule.template,
    reportMinutes: rule.reportMinutes,
    activeReportMinute,
    signalStartBeforeReportMinutes: rule.signalStartBeforeReportMinutes,
    signalEndAfterReportMinutes: rule.signalEndAfterReportMinutes,
    windowLabel: reportWindowLabel(rule),
    windowRangesLabel: reportWindowRangesLabel(rule),
  }
}

export function isCitySignalWindow(city: City, date = new Date()) {
  return citySignalWindowState(city, date).active
}
