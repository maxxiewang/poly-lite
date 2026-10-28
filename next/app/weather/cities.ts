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
  /** Airport point used for model forecasts, rather than a city-centre geocode. */
  latitude: number
  longitude: number
  /** User-assigned tier based on descriptive historical rankings; not a trading signal. */
  experience: CityExperience
  /** Expected METAR issue minutes in each UTC hour; this is a schedule, not an observation timestamp. */
  metarReportMinutes: readonly number[]
}

export type CityExperience = {
  score: number | null
  note: string | null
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
const weatherCityDefinitions: Array<Omit<WeatherCity, 'experience' | 'metarReportMinutes' | 'displayOrder'>> = [
  { id: 1, nameCn: '惠灵顿', nameEn: 'Wellington', country: '新西兰', region: 'asia', timezone: 'Pacific/Auckland', airportName: 'Wellington International Airport', airportCode: 'NZWN', latitude: -41.3271, longitude: 174.808 },
  { id: 2, nameCn: '首尔', nameEn: 'Seoul', country: '韩国', region: 'asia', timezone: 'Asia/Seoul', airportName: 'Incheon International Airport', airportCode: 'RKSI', latitude: 37.4691, longitude: 126.4505 },
  { id: 3, nameCn: '东京', nameEn: 'Tokyo', country: '日本', region: 'asia', timezone: 'Asia/Tokyo', airportName: 'Tokyo Haneda Airport', airportCode: 'RJTT', latitude: 35.5494, longitude: 139.7798 },
  { id: 39, nameCn: '釜山', nameEn: 'Busan', country: '韩国', region: 'asia', timezone: 'Asia/Seoul', airportName: 'Gimhae International Airport', airportCode: 'RKPK', latitude: 35.1796, longitude: 128.9382 },
  { id: 4, nameCn: '北京', nameEn: 'Beijing', country: '中国', region: 'asia', timezone: 'Asia/Shanghai', airportName: 'Beijing Capital Airport', airportCode: 'ZBAA', latitude: 40.0801, longitude: 116.5846 },
  { id: 52, nameCn: '济南', nameEn: 'Jinan', country: '中国', region: 'asia', timezone: 'Asia/Shanghai', airportName: 'Jinan Yaoqiang International Airport', airportCode: 'ZSJN', latitude: 36.856, longitude: 117.206 },
  { id: 53, nameCn: '郑州', nameEn: 'Zhengzhou', country: '中国', region: 'asia', timezone: 'Asia/Shanghai', airportName: 'Zhengzhou Xinzheng International Airport', airportCode: 'ZHCC', latitude: 34.52, longitude: 113.834 },
  { id: 5, nameCn: '成都', nameEn: 'Chengdu', country: '中国', region: 'asia', timezone: 'Asia/Shanghai', airportName: 'Chengdu Shuangliu International Airport', airportCode: 'ZUUU', latitude: 30.5785, longitude: 103.9471 },
  { id: 6, nameCn: '重庆', nameEn: 'Chongqing', country: '中国', region: 'asia', timezone: 'Asia/Shanghai', airportName: 'Chongqing Jiangbei International Airport', airportCode: 'ZUCK', latitude: 29.7192, longitude: 106.6417 },
  { id: 7, nameCn: '上海', nameEn: 'Shanghai', country: '中国', region: 'asia', timezone: 'Asia/Shanghai', airportName: 'Shanghai Pudong International Airport', airportCode: 'ZSPD', latitude: 31.1478, longitude: 121.7981 },
  { id: 8, nameCn: '深圳', nameEn: 'Shenzhen', country: '中国', region: 'asia', timezone: 'Asia/Shanghai', airportName: "Shenzhen Bao'an International Airport", airportCode: 'ZGSZ', latitude: 22.6393, longitude: 113.8107 },
  { id: 48, nameCn: '广州', nameEn: 'Guangzhou', country: '中国', region: 'asia', timezone: 'Asia/Shanghai', airportName: 'Guangzhou Baiyun International Airport', airportCode: 'ZGGG', latitude: 23.3924, longitude: 113.2988 },
  { id: 9, nameCn: '台北', nameEn: 'Taipei', country: '中国', region: 'asia', timezone: 'Asia/Taipei', airportName: 'Taipei Songshan Airport', airportCode: 'RCSS', latitude: 25.0697, longitude: 121.5525 },
  { id: 10, nameCn: '武汉', nameEn: 'Wuhan', country: '中国', region: 'asia', timezone: 'Asia/Shanghai', airportName: 'Wuhan Tianhe International Airport', airportCode: 'ZHHH', latitude: 30.7748, longitude: 114.2081 },
  { id: 49, nameCn: '青岛', nameEn: 'Qingdao', country: '中国', region: 'asia', timezone: 'Asia/Shanghai', airportName: 'Qingdao Jiaodong International Airport', airportCode: 'ZSQD', latitude: 36.3619, longitude: 120.0882 },
  { id: 11, nameCn: '香港', nameEn: 'Hong Kong', country: '中国香港', region: 'asia', timezone: 'Asia/Hong_Kong', airportName: 'Hong Kong International Airport', airportCode: 'VHHH', latitude: 22.308, longitude: 113.9185 },
  { id: 12, nameCn: '新加坡', nameEn: 'Singapore', country: '新加坡', region: 'asia', timezone: 'Asia/Singapore', airportName: 'Singapore Changi Airport', airportCode: 'WSSS', latitude: 1.3644, longitude: 103.9915 },
  { id: 40, nameCn: '吉隆坡', nameEn: 'Kuala Lumpur', country: '马来西亚', region: 'asia', timezone: 'Asia/Kuala_Lumpur', airportName: 'Kuala Lumpur International Airport', airportCode: 'WMKK', latitude: 2.7456, longitude: 101.7072 },
  { id: 50, nameCn: '马尼拉', nameEn: 'Manila', country: '菲律宾', region: 'asia', timezone: 'Asia/Manila', airportName: 'Ninoy Aquino International Airport', airportCode: 'RPLL', latitude: 14.507, longitude: 121.004 },
  { id: 13, nameCn: '勒克瑙', nameEn: 'Lucknow', country: '印度', region: 'asia', timezone: 'Asia/Kolkata', airportName: 'Lucknow Airport', airportCode: 'VILK', latitude: 26.7606, longitude: 80.8893 },
  { id: 51, nameCn: '卡拉奇', nameEn: 'Karachi', country: '巴基斯坦', region: 'asia', timezone: 'Asia/Karachi', airportName: 'Jinnah International Airport', airportCode: 'OPKC', latitude: 24.902, longitude: 67.139 },

  { id: 14, nameCn: '莫斯科', nameEn: 'Moscow', country: '俄罗斯', region: 'europe', timezone: 'Europe/Moscow', airportName: 'Moscow Vnukovo Airport', airportCode: 'UUWW', latitude: 55.5915, longitude: 37.2615 },
  { id: 15, nameCn: '安卡拉', nameEn: 'Ankara', country: '土耳其', region: 'europe', timezone: 'Europe/Istanbul', airportName: 'Ankara Esenboga Airport', airportCode: 'LTAC', latitude: 40.1281, longitude: 32.9951 },
  { id: 16, nameCn: '伊斯坦布尔', nameEn: 'Istanbul', country: '土耳其', region: 'europe', timezone: 'Europe/Istanbul', airportName: 'Istanbul Airport', airportCode: 'LTFM', latitude: 41.2753, longitude: 28.7519 },
  { id: 42, nameCn: '吉达', nameEn: 'Jeddah', country: '沙特阿拉伯', region: 'europe', timezone: 'Asia/Riyadh', airportName: 'King Abdulaziz International Airport', airportCode: 'OEJN', latitude: 21.6702, longitude: 39.1525 },
  { id: 17, nameCn: '特拉维夫', nameEn: 'Tel Aviv', country: '以色列', region: 'europe', timezone: 'Asia/Jerusalem', airportName: 'Ben Gurion Airport', airportCode: 'LLBG', latitude: 32.0114, longitude: 34.8867 },
  { id: 43, nameCn: '赫尔辛基', nameEn: 'Helsinki', country: '芬兰', region: 'europe', timezone: 'Europe/Helsinki', airportName: 'Helsinki Airport', airportCode: 'EFHK', latitude: 60.3172, longitude: 24.9633 },
  { id: 44, nameCn: '开普敦', nameEn: 'Cape Town', country: '南非', region: 'europe', timezone: 'Africa/Johannesburg', airportName: 'Cape Town International Airport', airportCode: 'FACT', latitude: -33.97, longitude: 18.5975 },
  { id: 18, nameCn: '华沙', nameEn: 'Warsaw', country: '波兰', region: 'europe', timezone: 'Europe/Warsaw', airportName: 'Warsaw Chopin Airport', airportCode: 'EPWA', latitude: 52.1657, longitude: 20.9671 },
  { id: 19, nameCn: '巴黎', nameEn: 'Paris', country: '法国', region: 'europe', timezone: 'Europe/Paris', airportName: 'Paris-Le Bourget Airport', airportCode: 'LFPB', latitude: 48.9694, longitude: 2.4414 },
  { id: 20, nameCn: '米兰', nameEn: 'Milan', country: '意大利', region: 'europe', timezone: 'Europe/Rome', airportName: 'Milano Malpensa Airport', airportCode: 'LIMC', latitude: 45.6286, longitude: 8.7236 },
  { id: 21, nameCn: '慕尼黑', nameEn: 'Munich', country: '德国', region: 'europe', timezone: 'Europe/Berlin', airportName: 'Munich Airport', airportCode: 'EDDM', latitude: 48.3538, longitude: 11.7861 },
  { id: 22, nameCn: '马德里', nameEn: 'Madrid', country: '西班牙', region: 'europe', timezone: 'Europe/Madrid', airportName: 'Adolfo Suarez Madrid-Barajas Airport', airportCode: 'LEMD', latitude: 40.4722, longitude: -3.5608 },
  { id: 45, nameCn: '阿姆斯特丹', nameEn: 'Amsterdam', country: '荷兰', region: 'europe', timezone: 'Europe/Amsterdam', airportName: 'Amsterdam Airport Schiphol', airportCode: 'EHAM', latitude: 52.3105, longitude: 4.7683 },
  { id: 23, nameCn: '伦敦', nameEn: 'London', country: '英国', region: 'europe', timezone: 'Europe/London', airportName: 'London City Airport', airportCode: 'EGLC', latitude: 51.5053, longitude: 0.0553 },

  { id: 24, nameCn: '布宜诺斯艾利斯', nameEn: 'Buenos Aires', country: '阿根廷', region: 'america', timezone: 'America/Argentina/Buenos_Aires', airportName: 'Ezeiza International Airport', airportCode: 'SAEZ', latitude: -34.8222, longitude: -58.5358 },
  { id: 25, nameCn: '圣保罗', nameEn: 'Sao Paulo', country: '巴西', region: 'america', timezone: 'America/Sao_Paulo', airportName: 'Sao Paulo-Guarulhos International Airport', airportCode: 'SBGR', latitude: -23.4294, longitude: -46.4686 },
  { id: 26, nameCn: '多伦多', nameEn: 'Toronto', country: '加拿大', region: 'america', timezone: 'America/Toronto', airportName: 'Toronto Pearson Airport', airportCode: 'CYYZ', latitude: 43.6777, longitude: -79.6248 },
  { id: 27, nameCn: '纽约', nameEn: 'NYC', country: '美国', region: 'america', timezone: 'America/New_York', airportName: 'LaGuardia Airport', airportCode: 'KLGA', latitude: 40.7747, longitude: -73.8719 },
  { id: 28, nameCn: '迈阿密', nameEn: 'Miami', country: '美国', region: 'america', timezone: 'America/New_York', airportName: 'Miami International Airport', airportCode: 'KMIA', latitude: 25.7959, longitude: -80.287 },
  { id: 47, nameCn: '巴拿马城', nameEn: 'Panama City', country: '巴拿马', region: 'america', timezone: 'America/Panama', airportName: 'Marcos A. Gelabert International Airport', airportCode: 'MPMG', latitude: 8.97334, longitude: -79.555603 },
  { id: 29, nameCn: '亚特兰大', nameEn: 'Atlanta', country: '美国', region: 'america', timezone: 'America/New_York', airportName: 'Hartsfield-Jackson Atlanta International Airport', airportCode: 'KATL', latitude: 33.6407, longitude: -84.4277 },
  { id: 30, nameCn: '芝加哥', nameEn: 'Chicago', country: '美国', region: 'america', timezone: 'America/Chicago', airportName: "Chicago O'Hare International Airport", airportCode: 'KORD', latitude: 41.9742, longitude: -87.9073 },
  { id: 31, nameCn: '奥斯汀', nameEn: 'Austin', country: '美国', region: 'america', timezone: 'America/Chicago', airportName: 'Austin-Bergstrom International Airport', airportCode: 'KAUS', latitude: 30.1975, longitude: -97.6664 },
  { id: 32, nameCn: '达拉斯', nameEn: 'Dallas', country: '美国', region: 'america', timezone: 'America/Chicago', airportName: 'Dallas Love Field', airportCode: 'KDAL', latitude: 32.8471, longitude: -96.8517 },
  { id: 33, nameCn: '休斯顿', nameEn: 'Houston', country: '美国', region: 'america', timezone: 'America/Chicago', airportName: 'William P. Hobby Airport', airportCode: 'KHOU', latitude: 29.6456, longitude: -95.2789 },
  { id: 34, nameCn: '墨西哥城', nameEn: 'Mexico City', country: '墨西哥', region: 'america', timezone: 'America/Mexico_City', airportName: 'Mexico City International Airport', airportCode: 'MMMX', latitude: 19.4361, longitude: -99.0719 },
  { id: 35, nameCn: '丹佛', nameEn: 'Denver', country: '美国', region: 'america', timezone: 'America/Denver', airportName: 'Buckley Space Force Base', airportCode: 'KBKF', latitude: 39.71, longitude: -104.7575 },
  { id: 36, nameCn: '洛杉矶', nameEn: 'Los Angeles', country: '美国', region: 'america', timezone: 'America/Los_Angeles', airportName: 'Los Angeles International Airport', airportCode: 'KLAX', latitude: 33.9416, longitude: -118.4085 },
  { id: 37, nameCn: '旧金山', nameEn: 'San Francisco', country: '美国', region: 'america', timezone: 'America/Los_Angeles', airportName: 'San Francisco International Airport', airportCode: 'KSFO', latitude: 37.6213, longitude: -122.379 },
  { id: 38, nameCn: '西雅图', nameEn: 'Seattle', country: '美国', region: 'america', timezone: 'America/Los_Angeles', airportName: 'Seattle-Tacoma International Airport', airportCode: 'KSEA', latitude: 47.4502, longitude: -122.3088 },
]

/**
 * Card ordering is product configuration, separate from source declaration order.
 * Each regional sequence follows the user's qualitative priority ranking.
 */
const CITY_IDS_BY_DISPLAY_ORDER: Readonly<Record<WeatherCity['region'], readonly number[]>> = {
  asia: [3, 49, 50, 51, 8, 9, 5, 6, 1, 2, 4, 11, 13, 39, 7, 48, 10, 12, 40, 52, 53],
  europe: [17, 16, 22, 18, 23, 14, 43, 44, 20, 21, 45, 15, 42, 19],
  america: [24, 30, 25, 26, 47, 33, 29, 36, 37, 31, 32, 34, 28, 35, 38, 27],
}

/**
 * Scores assigned by the user on 2026-10-28 from the 47-city upward-rate rank-sum report:
 * output/weather/first_observed_price_bands_47_cities/47城向上率总积分排行榜.md
 * Ranks 1–8 => 5, 9–17 => 4, 18–21 (through Cape Town) => 3; all other
 * configured cities => 2, including cities outside the report. These are
 * descriptive research priorities, not validated trading rules. Notes retain
 * the user's original 2026-09-18 wording, independently of the updated scores.
 */
const CITY_EXPERIENCE_BY_ID: Readonly<Record<number, CityExperience>> = {
  1: { score: 2, note: '1点20到2点半之前有一点小机会？但是后面太差了' },
  2: { score: 3, note: '1点到2点半之间有小机会' },
  3: { score: 2, note: null },
  4: { score: 2, note: '三点半之后可能会好点，但利润率估计非常低' },
  5: { score: 2, note: '早盘75+高水有机会，估计是阴雨天那种吧' },
  6: { score: 5, note: '早盘高水，或是四点之后' },
  7: { score: 2, note: '稀稀拉拉，算了' },
  8: { score: 4, note: '四点之后比想像中稳定' },
  9: { score: 2, note: '这个还是要观察，因为有换过规则，不确定' },
  10: { score: 2, note: null },
  11: { score: 2, note: '三点之后的70，但利润率低' },
  12: { score: 2, note: null },
  13: { score: 2, note: '3点半之后么，可能吧' },
  14: { score: 2, note: '三点半之后，但利润率低' },
  15: { score: 2, note: null },
  16: { score: 4, note: '一点半后挺稳' },
  17: { score: 2, note: '11.20之后都好' },
  18: { score: 5, note: '四点半之后，但挺稳' },
  19: { score: 2, note: null },
  20: { score: 4, note: '看不懂' },
  21: { score: 2, note: '狭窄' },
  22: { score: 2, note: '75下么，需要再研究吧，3.30或4点肯定没问题' },
  23: { score: 2, note: '三点后，还要观察' },
  24: { score: 2, note: '四点很不错，三点可观察' },
  25: { score: 2, note: '一点可研究' },
  26: { score: 4, note: '两点之后表现很好' },
  27: { score: 2, note: null },
  28: { score: 2, note: null },
  29: { score: 4, note: '四点之后好' },
  30: { score: 4, note: '回测表现特别好，全绿' },
  31: { score: 5, note: '四点后很好' },
  32: { score: 5, note: '十二点半后不错' },
  33: { score: 5, note: '70以上概率奇好，三之后奇好' },
  34: { score: 5, note: '三点半后稳定' },
  35: { score: 4, note: null },
  36: { score: 3, note: '难道和上海一样，争夺都在早上？' },
  37: { score: 4, note: '十二点半后奇好' },
  38: { score: 2, note: null },
  39: { score: 2, note: '操作空间小' },
  40: { score: 2, note: null },
  42: { score: 2, note: null },
  43: { score: 2, note: '四点之后看吧' },
  44: { score: 3, note: '三点之后' },
  45: { score: 2, note: '五点后' },
  47: { score: 5, note: '十二点后那么好？' },
  48: { score: 2, note: null },
  49: { score: 5, note: null },
  50: { score: 3, note: '11点之后都还可，但要观察' },
  51: { score: 4, note: '2点那一报很关键' },
  52: { score: 2, note: null },
  53: { score: 2, note: null },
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
    const experience = CITY_EXPERIENCE_BY_ID[city.id]
    if (!experience) throw new Error(`城市 ${city.id} 缺少用户评分配置`)
    return { ...city, displayOrder, experience, metarReportMinutes: METAR_REPORT_MINUTES_BY_ICAO[city.airportCode] ?? [] }
  }).sort((left, right) => left.displayOrder - right.displayOrder)
}

export const weatherCities = createWeatherCities()

export function experienceFor(cityId: number): CityExperience {
  const experience = CITY_EXPERIENCE_BY_ID[cityId]
  if (!experience) throw new Error(`城市 ${cityId} 缺少用户评分配置`)
  return experience
}
