# Polymarket highest-temperature city start dates

Generated at `2026-08-18T13:08:40+00:00`.

City enum source: `next/app/weatherlist/cities.ts`.

The date below means the date named in the event slug/title, not the API `startDate`.

Verification method:

1. Construct and query modern and legacy slug forms for every city/date.
2. Search each city's history independently to catch old aliases such as `jan`, `feb`, and `new-york-city`.
3. Query every selected first-event slug again and verify its title and date.

```text
highest-temperature-in-{city}-on-{month}-{day}-{year}  # modern
highest-temperature-in-{city}-on-{month}-{day}        # legacy full month
highest-temperature-in-{city}-on-{mon}-{day}          # legacy short month
```

- Checked range: **2025-01-01 through 2026-08-18**
- City enum count: **51**
- Candidate slugs checked: **69088**
- Cities with a matching slug: **51**
- Earliest dates independently confirmed by `title_search`: **51/51**
- Final slugs individually reverified: **51/51**

| ID | City enum | First market date | First market opened (UTC) | First event slug |
|---:|---|---:|---|---|
| 1 | Wellington | 2026-01-22 | 2026-01-20T11:19:04.534952Z | [highest-temperature-in-wellington-on-january-22](https://polymarket.com/event/highest-temperature-in-wellington-on-january-22) |
| 2 | Seoul | 2025-12-06 | 2025-12-05T17:41:11.208876Z | [highest-temperature-in-seoul-on-december-6](https://polymarket.com/event/highest-temperature-in-seoul-on-december-6) |
| 3 | Tokyo | 2026-03-10 | 2026-03-09T17:29:34.002942Z | [highest-temperature-in-tokyo-on-march-10-2026](https://polymarket.com/event/highest-temperature-in-tokyo-on-march-10-2026) |
| 39 | Busan | 2026-04-03 | 2026-04-03T01:00:31.482925Z | [highest-temperature-in-busan-on-april-3-2026](https://polymarket.com/event/highest-temperature-in-busan-on-april-3-2026) |
| 4 | Beijing | 2026-03-20 | 2026-03-19T22:58:35.260081Z | [highest-temperature-in-beijing-on-march-20-2026](https://polymarket.com/event/highest-temperature-in-beijing-on-march-20-2026) |
| 52 | Jinan | 2026-05-20 | 2026-05-19T17:46:54.686087Z | [highest-temperature-in-jinan-on-may-20-2026](https://polymarket.com/event/highest-temperature-in-jinan-on-may-20-2026) |
| 53 | Zhengzhou | 2026-05-20 | 2026-05-19T17:50:51.166017Z | [highest-temperature-in-zhengzhou-on-may-20-2026](https://polymarket.com/event/highest-temperature-in-zhengzhou-on-may-20-2026) |
| 5 | Chengdu | 2026-03-20 | 2026-03-19T23:04:22.242412Z | [highest-temperature-in-chengdu-on-march-20-2026](https://polymarket.com/event/highest-temperature-in-chengdu-on-march-20-2026) |
| 6 | Chongqing | 2026-03-20 | 2026-03-19T22:56:05.850472Z | [highest-temperature-in-chongqing-on-march-20-2026](https://polymarket.com/event/highest-temperature-in-chongqing-on-march-20-2026) |
| 7 | Shanghai | 2026-03-13 | 2026-03-11T10:17:54.126247Z | [highest-temperature-in-shanghai-on-march-13-2026](https://polymarket.com/event/highest-temperature-in-shanghai-on-march-13-2026) |
| 8 | Shenzhen | 2026-03-20 | 2026-03-19T23:04:21.441511Z | [highest-temperature-in-shenzhen-on-march-20-2026](https://polymarket.com/event/highest-temperature-in-shenzhen-on-march-20-2026) |
| 48 | Guangzhou | 2026-04-15 | 2026-04-14T22:12:27.052645Z | [highest-temperature-in-guangzhou-on-april-15-2026](https://polymarket.com/event/highest-temperature-in-guangzhou-on-april-15-2026) |
| 9 | Taipei | 2026-03-16 | 2026-03-16T18:19:49.465596Z | [highest-temperature-in-taipei-on-march-16-2026](https://polymarket.com/event/highest-temperature-in-taipei-on-march-16-2026) |
| 10 | Wuhan | 2026-03-20 | 2026-03-19T22:58:35.876135Z | [highest-temperature-in-wuhan-on-march-20-2026](https://polymarket.com/event/highest-temperature-in-wuhan-on-march-20-2026) |
| 49 | Qingdao | 2026-04-27 | 2026-04-27T22:14:23.412634Z | [highest-temperature-in-qingdao-on-april-27-2026](https://polymarket.com/event/highest-temperature-in-qingdao-on-april-27-2026) |
| 11 | Hong Kong | 2026-03-13 | 2026-03-11T10:17:54.294793Z | [highest-temperature-in-hong-kong-on-march-13-2026](https://polymarket.com/event/highest-temperature-in-hong-kong-on-march-13-2026) |
| 12 | Singapore | 2026-03-13 | 2026-03-11T10:17:57.800847Z | [highest-temperature-in-singapore-on-march-13-2026](https://polymarket.com/event/highest-temperature-in-singapore-on-march-13-2026) |
| 40 | Kuala Lumpur | 2026-04-03 | 2026-04-03T01:08:22.77048Z | [highest-temperature-in-kuala-lumpur-on-april-3-2026](https://polymarket.com/event/highest-temperature-in-kuala-lumpur-on-april-3-2026) |
| 50 | Manila | 2026-04-15 | 2026-04-14T23:44:32.465789Z | [highest-temperature-in-manila-on-april-15-2026](https://polymarket.com/event/highest-temperature-in-manila-on-april-15-2026) |
| 51 | Karachi | 2026-04-15 | 2026-04-14T23:16:07.623331Z | [highest-temperature-in-karachi-on-april-15-2026](https://polymarket.com/event/highest-temperature-in-karachi-on-april-15-2026) |
| 13 | Lucknow | 2026-03-05 | 2026-03-03T11:13:39.312878Z | [highest-temperature-in-lucknow-on-march-5-2026](https://polymarket.com/event/highest-temperature-in-lucknow-on-march-5-2026) |
| 14 | Moscow | 2026-03-30 | 2026-03-29T19:23:35.150228Z | [highest-temperature-in-moscow-on-march-30-2026](https://polymarket.com/event/highest-temperature-in-moscow-on-march-30-2026) |
| 15 | Ankara | 2026-01-22 | 2026-01-20T11:19:04.536129Z | [highest-temperature-in-ankara-on-january-22](https://polymarket.com/event/highest-temperature-in-ankara-on-january-22) |
| 16 | Istanbul | 2026-03-30 | 2026-03-29T17:59:34.024902Z | [highest-temperature-in-istanbul-on-march-30-2026](https://polymarket.com/event/highest-temperature-in-istanbul-on-march-30-2026) |
| 42 | Jeddah | 2026-04-09 | 2026-04-09T22:08:43.966421Z | [highest-temperature-in-jeddah-on-april-9-2026](https://polymarket.com/event/highest-temperature-in-jeddah-on-april-9-2026) |
| 17 | Tel Aviv | 2026-03-10 | 2026-03-09T17:43:29.582961Z | [highest-temperature-in-tel-aviv-on-march-10-2026](https://polymarket.com/event/highest-temperature-in-tel-aviv-on-march-10-2026) |
| 43 | Helsinki | 2026-04-03 | 2026-04-03T01:04:30.204369Z | [highest-temperature-in-helsinki-on-april-3-2026](https://polymarket.com/event/highest-temperature-in-helsinki-on-april-3-2026) |
| 44 | Cape Town | 2026-04-09 | 2026-04-09T22:12:10.391816Z | [highest-temperature-in-cape-town-on-april-9-2026](https://polymarket.com/event/highest-temperature-in-cape-town-on-april-9-2026) |
| 18 | Warsaw | 2026-03-16 | 2026-03-16T17:26:09.121998Z | [highest-temperature-in-warsaw-on-march-16-2026](https://polymarket.com/event/highest-temperature-in-warsaw-on-march-16-2026) |
| 19 | Paris | 2026-02-11 | 2026-02-11T18:24:03.659061Z | [highest-temperature-in-paris-on-february-11-2026](https://polymarket.com/event/highest-temperature-in-paris-on-february-11-2026) |
| 20 | Milan | 2026-03-16 | 2026-03-16T17:26:09.058057Z | [highest-temperature-in-milan-on-march-16-2026](https://polymarket.com/event/highest-temperature-in-milan-on-march-16-2026) |
| 21 | Munich | 2026-03-05 | 2026-03-03T11:09:59.567051Z | [highest-temperature-in-munich-on-march-5-2026](https://polymarket.com/event/highest-temperature-in-munich-on-march-5-2026) |
| 22 | Madrid | 2026-03-16 | 2026-03-16T17:28:27.596043Z | [highest-temperature-in-madrid-on-march-16-2026](https://polymarket.com/event/highest-temperature-in-madrid-on-march-16-2026) |
| 45 | Amsterdam | 2026-04-03 | 2026-04-03T01:04:29.794721Z | [highest-temperature-in-amsterdam-on-april-3-2026](https://polymarket.com/event/highest-temperature-in-amsterdam-on-april-3-2026) |
| 23 | London | 2025-01-22 | 2025-01-21T16:53:12.208224Z | [highest-temperature-in-london-on-jan-22](https://polymarket.com/event/highest-temperature-in-london-on-jan-22) |
| 24 | Buenos Aires | 2025-12-06 | 2025-12-05T17:32:02.983343Z | [highest-temperature-in-buenos-aires-on-december-6](https://polymarket.com/event/highest-temperature-in-buenos-aires-on-december-6) |
| 25 | Sao Paulo | 2026-02-11 | 2026-02-11T18:24:03.907341Z | [highest-temperature-in-sao-paulo-on-february-11-2026](https://polymarket.com/event/highest-temperature-in-sao-paulo-on-february-11-2026) |
| 26 | Toronto | 2025-12-06 | 2025-12-05T17:32:03.65158Z | [highest-temperature-in-toronto-on-december-6](https://polymarket.com/event/highest-temperature-in-toronto-on-december-6) |
| 27 | NYC | 2025-01-22 | 2025-01-21T16:53:11.702065Z | [highest-temperature-in-nyc-on-jan-22](https://polymarket.com/event/highest-temperature-in-nyc-on-jan-22) |
| 28 | Miami | 2025-12-04 | 2025-12-04T01:02:07.436595Z | [highest-temperature-in-miami-on-december-4](https://polymarket.com/event/highest-temperature-in-miami-on-december-4) |
| 47 | Panama City | 2026-04-03 | 2026-04-03T01:14:27.418445Z | [highest-temperature-in-panama-city-on-april-3-2026](https://polymarket.com/event/highest-temperature-in-panama-city-on-april-3-2026) |
| 29 | Atlanta | 2025-12-05 | 2025-12-04T18:23:50.443131Z | [highest-temperature-in-atlanta-on-december-5](https://polymarket.com/event/highest-temperature-in-atlanta-on-december-5) |
| 30 | Chicago | 2025-12-04 | 2025-12-04T00:10:27.189745Z | [highest-temperature-in-chicago-on-december-4](https://polymarket.com/event/highest-temperature-in-chicago-on-december-4) |
| 31 | Austin | 2026-03-24 | 2026-03-20T10:32:13.963911Z | [highest-temperature-in-austin-on-march-24-2026](https://polymarket.com/event/highest-temperature-in-austin-on-march-24-2026) |
| 32 | Dallas | 2025-12-04 | 2025-12-04T00:10:27.268737Z | [highest-temperature-in-dallas-on-december-4](https://polymarket.com/event/highest-temperature-in-dallas-on-december-4) |
| 33 | Houston | 2026-03-24 | 2026-03-20T10:32:14.63923Z | [highest-temperature-in-houston-on-march-24-2026](https://polymarket.com/event/highest-temperature-in-houston-on-march-24-2026) |
| 34 | Mexico City | 2026-03-30 | 2026-03-29T20:44:04.072971Z | [highest-temperature-in-mexico-city-on-march-30-2026](https://polymarket.com/event/highest-temperature-in-mexico-city-on-march-30-2026) |
| 35 | Denver | 2025-12-04 | 2025-12-04T01:13:33.018546Z | [highest-temperature-in-denver-on-december-4](https://polymarket.com/event/highest-temperature-in-denver-on-december-4) |
| 36 | Los Angeles | 2025-12-04 | 2025-12-04T00:10:27.120773Z | [highest-temperature-in-los-angeles-on-december-4](https://polymarket.com/event/highest-temperature-in-los-angeles-on-december-4) |
| 37 | San Francisco | 2026-03-24 | 2026-03-20T10:23:40.618334Z | [highest-temperature-in-san-francisco-on-march-24-2026](https://polymarket.com/event/highest-temperature-in-san-francisco-on-march-24-2026) |
| 38 | Seattle | 2025-12-05 | 2025-12-04T18:23:50.453667Z | [highest-temperature-in-seattle-on-december-5](https://polymarket.com/event/highest-temperature-in-seattle-on-december-5) |

## Year summary

- Started in 2025: **12** current-enum cities
- Started in 2026: **39** current-enum cities

This table is restricted to the current project enum. Historical weather events also exist for labels not in that enum, including DC, Dubai, Phoenix, Jakarta, and Lagos.

## Rebuild

```powershell
python scripts/generate_polymarket_weather_city_starts.py
```

Regenerate after changing the city enum or when Polymarket backfills historical slugs.
