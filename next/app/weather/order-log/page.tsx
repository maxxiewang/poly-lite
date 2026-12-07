import { PCLayout } from '@/components/layout/PCLayout'
import OrderLog, { type Filters } from './OrderLog'

export const dynamic = 'force-dynamic'
export default function Page({ searchParams }: { searchParams: Filters }) {
  return <PCLayout terminal="market"><OrderLog filters={searchParams}/></PCLayout>
}
