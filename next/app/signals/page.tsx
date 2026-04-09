import { SignalsList } from '@/components/signals/SignalsList'
import { PCLayout } from '@/components/layout/PCLayout'

export default function SignalsPage() {
  return (
    <PCLayout>
      <div className="min-h-[calc(100vh-80px)]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4">
          <SignalsList />
        </div>
      </div>
    </PCLayout>
  )
}
