export type WeatherCity = {
  id: number
  nameCn: string
  nameEn: string
  country: string
  region: 'asia' | 'europe' | 'america'
  /** Stable card position within the dashboard's regional reading order. */
  displayOrder: number
  timezone: string
  airportName: string
  airportCode: string
  /** Expected METAR issue minutes in each UTC hour; this is a schedule, not an observation timestamp. */
  metarReportMinutes: readonly number[]
}

// Static station schedules migrated from the former focus-weather page.  The
// minute is interpreted in UTC (for example, [0, 30] means HH:00 / HH:30 UTC),
// while all observed METAR timestamps continue to be rendered in city-local
// time elsewhere in the dashboard.
const METAR_REPORT_MINUTES_BY_ICAO: Readonly<Record<string, readonly number[]>> = {
  NZWN: [0, 30], RKSI: [0, 30], RJTT: [0, 30], ZBAA: [0, 30], ZSPD: [0, 30], RCSS: [0, 30],
  VHHH: [0, 30], WSSS: [0, 30], WMKK: [0, 30], VILK: [0, 30], UUWW: [0, 30], EPWA: [0, 30],
  LFPB: [0, 30], LEMD: [0, 30], ZGGG: [0, 30], OPKC: [0, 30],
  RKPK: [0], ZUUU: [0], ZUCK: [0], ZGSZ: [0], ZHHH: [0], ZSJN: [0], ZHCC: [0], OEJN: [0],
  FACT: [0], SAEZ: [0], SBGR: [0], CYYZ: [0], MPMG: [0], ZSQD: [0], RPLL: [0],
  LTAC: [20, 50], LTFM: [20, 50], LLBG: [20, 50], EFHK: [20, 50], LIMC: [20, 50], EDDM: [20, 50], EGLC: [20, 50],
  EHAM: [25, 55],
  KLGA: [51], KORD: [51], KATL: [52], KMIA: [53], KAUS: [53], KDAL: [53], KHOU: [53], KLAX: [53], KSEA: [53],
  KSFO: [56], KBKF: [56], MMMX: [40, 55],
}

// This is the former focus-weather city universe, expressed as application
// configuration rather than a copy of the removed weather_cities production
// table. Region follows the former page's Asia / Europe / America grouping.
const weatherCityDefinitions: Array<Omit<WeatherCity, 'metarReportMinutes' | 'displayOrder'>> = [
  { id: 1, nameCn: '惠灵顿', nameEn: 'Wellington', country: '新西兰', region: 'asia', timezone: 'Pacific/Auckland', airportName: 'Wellington International Airport', airportCode: 'NZWN' },
  { id: 2, nameCn: '首尔', nameEn: 'Seoul', country: '韩国', region: 'asia', timezone: 'Asia/Seoul', airportName: 'Incheon International Airport', airportCode: 'RKSI' },
  { id: 3, nameCn: '东京', nameEn: 'Tokyo', country: '日本', region: 'asia', timezone: 'Asia/Tokyo', airportName: 'Tokyo Haneda Airport', airportCode: 'RJTT' },
  { id: 39, nameCn: '釜山', nameEn: 'Busan', country: '韩国', region: 'asia', timezone: 'Asia/Seoul', airportName: 'Gimhae International Airport', airportCode: 'RKPK' },
  { id: 4, nameCn: '北京', nameEn: 'Beijing', country: '中国', region: 'asia', timezone: 'Asia/Shanghai', airportName: 'Beijing Capital Airport', airportCode: 'ZBAA' },
  { id: 52, nameCn: '济南', nameEn: 'Jinan', country: '中国', region: 'asia', timezone: 'Asia/Shanghai', airportName: 'Jinan Yaoqiang International Airport', airportCode: 'ZSJN' },
  { id: 53, nameCn: '郑州', nameEn: 'Zhengzhou', country: '中国', region: 'asia', timezone: 'Asia/Shanghai', airportName: 'Zhengzhou Xinzheng International Airport', airportCode: 'ZHCC' },
  { id: 5, nameCn: '成都', nameEn: 'Chengdu', country: '中国', region: 'asia', timezone: 'Asia/Shanghai', airportName: 'Chengdu Shuangliu International Airport', airportCode: 'ZUUU' },
  { id: 6, nameCn: '重庆', nameEn: 'Chongqing', country: '中国', region: 'asia', timezone: 'Asia/Shanghai', airportName: 'Chongqing Jiangbei International Airport', airportCode: 'ZUCK' },
  { id: 7, nameCn: '上海', nameEn: 'Shanghai', country: '中国', region: 'asia', timezone: 'Asia/Shanghai', airportName: 'Shanghai Pudong International Airport', airportCode: 'ZSPD' },
  { id: 8, nameCn: '深圳', nameEn: 'Shenzhen', country: '中国', region: 'asia', timezone: 'Asia/Shanghai', airportName: "Shenzhen Bao'an International Airport", airportCode: 'ZGSZ' },
  { id: 48, nameCn: '广州', nameEn: 'Guangzhou', country: '中国', region: 'asia', timezone: 'Asia/Shanghai', airportName: 'Guangzhou Baiyun International Airport', airportCode: 'ZGGG' },
  { id: 9, nameCn: '台北', nameEn: 'Taipei', country: '中国', region: 'asia', timezone: 'Asia/Taipei', airportName: 'Taipei Songshan Airport', airportCode: 'RCSS' },
  { id: 10, nameCn: '武汉', nameEn: 'Wuhan', country: '中国', region: 'asia', timezone: 'Asia/Shanghai', airportName: 'Wuhan Tianhe International Airport', airportCode: 'ZHHH' },
  { id: 49, nameCn: '青岛', nameEn: 'Qingdao', country: '中国', region: 'asia', timezone: 'Asia/Shanghai', airportName: 'Qingdao Jiaodong International Airport', airportCode: 'ZSQD' },
  { id: 11, nameCn: '香港', nameEn: 'Hong Kong', country: '中国香港', region: 'asia', timezone: 'Asia/Hong_Kong', airportName: 'Hong Kong International Airport', airportCode: 'VHHH' },
  { id: 12, nameCn: '新加坡', nameEn: 'Singapore', country: '新加坡', region: 'asia', timezone: 'Asia/Singapore', airportName: 'Singapore Changi Airport', airportCode: 'WSSS' },
  { id: 40, nameCn: '吉隆坡', nameEn: 'Kuala Lumpur', country: '马来西亚', region: 'asia', timezone: 'Asia/Kuala_Lumpur', airportName: 'Kuala Lumpur International Airport', airportCode: 'WMKK' },
  { id: 50, nameCn: '马尼拉', nameEn: 'Manila', country: '菲律宾', region: 'asia', timezone: 'Asia/Manila', airportName: 'Ninoy Aquino International Airport', airportCode: 'RPLL' },
  { id: 13, nameCn: '勒克瑙', nameEn: 'Lucknow', country: '印度', region: 'asia', timezone: 'Asia/Kolkata', airportName: 'Lucknow Airport', airportCode: 'VILK' },
  { id: 51, nameCn: '卡拉奇', nameEn: 'Karachi', country: '巴基斯坦', region: 'asia', timezone: 'Asia/Karachi', airportName: 'Jinnah International Airport', airportCode: 'OPKC' },

  { id: 14, nameCn: '莫斯科', nameEn: 'Moscow', country: '俄罗斯', region: 'europe', timezone: 'Europe/Moscow', airportName: 'Moscow Vnukovo Airport', airportCode: 'UUWW' },
  { id: 15, nameCn: '安卡拉', nameEn: 'Ankara', country: '土耳其', region: 'europe', timezone: 'Europe/Istanbul', airportName: 'Ankara Esenboga Airport', airportCode: 'LTAC' },
  { id: 16, nameCn: '伊斯坦布尔', nameEn: 'Istanbul', country: '土耳其', region: 'europe', timezone: 'Europe/Istanbul', airportName: 'Istanbul Airport', airportCode: 'LTFM' },
  { id: 42, nameCn: '吉达', nameEn: 'Jeddah', country: '沙特阿拉伯', region: 'europe', timezone: 'Asia/Riyadh', airportName: 'King Abdulaziz International Airport', airportCode: 'OEJN' },
  { id: 17, nameCn: '特拉维夫', nameEn: 'Tel Aviv', country: '以色列', region: 'europe', timezone: 'Asia/Jerusalem', airportName: 'Ben Gurion Airport', airportCode: 'LLBG' },
  { id: 43, nameCn: '赫尔辛基', nameEn: 'Helsinki', country: '芬兰', region: 'europe', timezone: 'Europe/Helsinki', airportName: 'Helsinki Airport', airportCode: 'EFHK' },
  { id: 44, nameCn: '开普敦', nameEn: 'Cape Town', country: '南非', region: 'europe', timezone: 'Africa/Johannesburg', airportName: 'Cape Town International Airport', airportCode: 'FACT' },
  { id: 18, nameCn: '华沙', nameEn: 'Warsaw', country: '波兰', region: 'europe', timezone: 'Europe/Warsaw', airportName: 'Warsaw Chopin Airport', airportCode: 'EPWA' },
  { id: 19, nameCn: '巴黎', nameEn: 'Paris', country: '法国', region: 'europe', timezone: 'Europe/Paris', airportName: 'Paris-Le Bourget Airport', airportCode: 'LFPB' },
  { id: 20, nameCn: '米兰', nameEn: 'Milan', country: '意大利', region: 'europe', timezone: 'Europe/Rome', airportName: 'Milano Malpensa Airport', airportCode: 'LIMC' },
  { id: 21, nameCn: '慕尼黑', nameEn: 'Munich', country: '德国', region: 'europe', timezone: 'Europe/Berlin', airportName: 'Munich Airport', airportCode: 'EDDM' },
  { id: 22, nameCn: '马德里', nameEn: 'Madrid', country: '西班牙', region: 'europe', timezone: 'Europe/Madrid', airportName: 'Adolfo Suarez Madrid-Barajas Airport', airportCode: 'LEMD' },
  { id: 45, nameCn: '阿姆斯特丹', nameEn: 'Amsterdam', country: '荷兰', region: 'europe', timezone: 'Europe/Amsterdam', airportName: 'Amsterdam Airport Schiphol', airportCode: 'EHAM' },
  { id: 23, nameCn: '伦敦', nameEn: 'London', country: '英国', region: 'europe', timezone: 'Europe/London', airportName: 'London City Airport', airportCode: 'EGLC' },

  { id: 24, nameCn: '布宜诺斯艾利斯', nameEn: 'Buenos Aires', country: '阿根廷', region: 'america', timezone: 'America/Argentina/Buenos_Aires', airportName: 'Ezeiza International Airport', airportCode: 'SAEZ' },
  { id: 25, nameCn: '圣保罗', nameEn: 'Sao Paulo', country: '巴西', region: 'america', timezone: 'America/Sao_Paulo', airportName: 'Sao Paulo-Guarulhos International Airport', airportCode: 'SBGR' },
  { id: 26, nameCn: '多伦多', nameEn: 'Toronto', country: '加拿大', region: 'america', timezone: 'America/Toronto', airportName: 'Toronto Pearson Airport', airportCode: 'CYYZ' },
  { id: 27, nameCn: '纽约', nameEn: 'NYC', country: '美国', region: 'america', timezone: 'America/New_York', airportName: 'LaGuardia Airport', airportCode: 'KLGA' },
  { id: 28, nameCn: '迈阿密', nameEn: 'Miami', country: '美国', region: 'america', timezone: 'America/New_York', airportName: 'Miami International Airport', airportCode: 'KMIA' },
  { id: 47, nameCn: '巴拿马城', nameEn: 'Panama City', country: '巴拿马', region: 'america', timezone: 'America/Panama', airportName: 'Marcos A. Gelabert International Airport', airportCode: 'MPMG' },
  { id: 29, nameCn: '亚特兰大', nameEn: 'Atlanta', country: '美国', region: 'america', timezone: 'America/New_York', airportName: 'Hartsfield-Jackson Atlanta International Airport', airportCode: 'KATL' },
  { id: 30, nameCn: '芝加哥', nameEn: 'Chicago', country: '美国', region: 'america', timezone: 'America/Chicago', airportName: "Chicago O'Hare International Airport", airportCode: 'KORD' },
  { id: 31, nameCn: '奥斯汀', nameEn: 'Austin', country: '美国', region: 'america', timezone: 'America/Chicago', airportName: 'Austin-Bergstrom International Airport', airportCode: 'KAUS' },
  { id: 32, nameCn: '达拉斯', nameEn: 'Dallas', country: '美国', region: 'america', timezone: 'America/Chicago', airportName: 'Dallas Love Field', airportCode: 'KDAL' },
  { id: 33, nameCn: '休斯顿', nameEn: 'Houston', country: '美国', region: 'america', timezone: 'America/Chicago', airportName: 'William P. Hobby Airport', airportCode: 'KHOU' },
  { id: 34, nameCn: '墨西哥城', nameEn: 'Mexico City', country: '墨西哥', region: 'america', timezone: 'America/Mexico_City', airportName: 'Mexico City International Airport', airportCode: 'MMMX' },
  { id: 35, nameCn: '丹佛', nameEn: 'Denver', country: '美国', region: 'america', timezone: 'America/Denver', airportName: 'Buckley Space Force Base', airportCode: 'KBKF' },
  { id: 36, nameCn: '洛杉矶', nameEn: 'Los Angeles', country: '美国', region: 'america', timezone: 'America/Los_Angeles', airportName: 'Los Angeles International Airport', airportCode: 'KLAX' },
  { id: 37, nameCn: '旧金山', nameEn: 'San Francisco', country: '美国', region: 'america', timezone: 'America/Los_Angeles', airportName: 'San Francisco International Airport', airportCode: 'KSFO' },
  { id: 38, nameCn: '西雅图', nameEn: 'Seattle', country: '美国', region: 'america', timezone: 'America/Los_Angeles', airportName: 'Seattle-Tacoma International Airport', airportCode: 'KSEA' },
]

/**
 * Card ordering is product configuration, separate from source declaration order.
 * Each region progresses from east to west; cities sharing a time zone retain
 * the established market-monitoring order.
 */
const CITY_IDS_BY_DISPLAY_ORDER: Readonly<Record<WeatherCity['region'], readonly number[]>> = {
  asia: [1, 2, 3, 39, 4, 52, 53, 5, 6, 7, 8, 48, 9, 10, 49, 11, 12, 40, 50, 13, 51],
  europe: [14, 15, 16, 42, 17, 43, 44, 18, 19, 20, 21, 22, 45, 23],
  america: [24, 25, 26, 27, 28, 47, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38],
}

const REGION_DISPLAY_ORDER: readonly WeatherCity['region'][] = ['asia', 'europe', 'america']

const displayOrderByCityId = new Map(
  REGION_DISPLAY_ORDER.flatMap((region, regionIndex) => CITY_IDS_BY_DISPLAY_ORDER[region].map((cityId, cityIndex) => [cityId, regionIndex * 100 + cityIndex] as const)),
)

function createWeatherCities(): WeatherCity[] {
  if (displayOrderByCityId.size !== weatherCityDefinitions.length) {
    throw new Error('天气城市展示顺序必须恰好包含每个城市一次')
  }

  return weatherCityDefinitions.map((city) => {
    const displayOrder = displayOrderByCityId.get(city.id)
    if (displayOrder === undefined) throw new Error(`城市 ${city.id} 缺少展示顺序`)
    if (!CITY_IDS_BY_DISPLAY_ORDER[city.region].includes(city.id)) throw new Error(`城市 ${city.id} 的区域与展示顺序不一致`)
    return { ...city, displayOrder, metarReportMinutes: METAR_REPORT_MINUTES_BY_ICAO[city.airportCode] ?? [] }
  }).sort((left, right) => left.displayOrder - right.displayOrder)
}

export const weatherCities = createWeatherCities()
