import { PCLayout } from '@/components/layout/PCLayout'
import WeatherEntryDashboard from './weather-entry/WeatherEntryDashboard'

export default function HomePage() {
  return <PCLayout terminal="sweep"><WeatherEntryDashboard /></PCLayout>
}
