export type WeatherCity = {
  id: number
  nameCn: string
  nameEn: string
  country: string
  timezone: string
  airportName: string
  airportCode: string
}

// The homepage intentionally keeps a small, actively-used set of cities.  This
// is application configuration, rather than a copy of the removed
// weather_cities production table.
export const weatherCities: WeatherCity[] = [
  { id: 4, nameCn: '北京', nameEn: 'Beijing', country: '中国', timezone: 'Asia/Shanghai', airportName: '北京首都国际机场', airportCode: 'ZBAA' },
  { id: 5, nameCn: '成都', nameEn: 'Chengdu', country: '中国', timezone: 'Asia/Shanghai', airportName: '成都双流国际机场', airportCode: 'ZUUU' },
  { id: 6, nameCn: '重庆', nameEn: 'Chongqing', country: '中国', timezone: 'Asia/Shanghai', airportName: '重庆江北国际机场', airportCode: 'ZUCK' },
  { id: 7, nameCn: '上海', nameEn: 'Shanghai', country: '中国', timezone: 'Asia/Shanghai', airportName: '上海浦东国际机场', airportCode: 'ZSPD' },
  { id: 8, nameCn: '深圳', nameEn: 'Shenzhen', country: '中国', timezone: 'Asia/Shanghai', airportName: '深圳宝安国际机场', airportCode: 'ZGSZ' },
  { id: 48, nameCn: '广州', nameEn: 'Guangzhou', country: '中国', timezone: 'Asia/Shanghai', airportName: '广州白云国际机场', airportCode: 'ZGGG' },
  { id: 10, nameCn: '武汉', nameEn: 'Wuhan', country: '中国', timezone: 'Asia/Shanghai', airportName: '武汉天河国际机场', airportCode: 'ZHHH' },
  { id: 49, nameCn: '青岛', nameEn: 'Qingdao', country: '中国', timezone: 'Asia/Shanghai', airportName: '青岛胶东国际机场', airportCode: 'ZSQD' },
  { id: 2, nameCn: '首尔', nameEn: 'Seoul', country: '韩国', timezone: 'Asia/Seoul', airportName: '仁川国际机场', airportCode: 'RKSI' },
  { id: 39, nameCn: '釜山', nameEn: 'Busan', country: '韩国', timezone: 'Asia/Seoul', airportName: '金海国际机场', airportCode: 'RKPK' },
]
