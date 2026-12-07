import OrderLog, { type Filters } from '@/app/weather/order-log/OrderLog'

export const dynamic = 'force-dynamic'
export default function Page({ searchParams }: { searchParams: Filters }) {
  return <OrderLog filters={searchParams}/>
}
