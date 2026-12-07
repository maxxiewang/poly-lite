import { PCLayout } from '@/components/layout/PCLayout'
import FileLogs from './FileLogs'
import Link from 'next/link'
import OrderLog, { type Filters } from './OrderLog'

export const dynamic = 'force-dynamic'
export default function Page({ searchParams }: { searchParams: Filters & {view?: string} }) {
  if (searchParams.view === 'files') return <FileLogs/>
  return <PCLayout terminal="logs"><OrderLog filters={searchParams}/><div className="mx-auto max-w-[1600px] px-3 sm:px-5 lg:px-8 pb-4"><Link href="/logs?view=files" className="text-sm underline">系统文件日志</Link></div></PCLayout>
}
