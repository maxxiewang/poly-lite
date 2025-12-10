import { SignalsList } from '@/components/signals/SignalsList'
import { PCLayout } from '@/components/layout/PCLayout'

export default function SignalsPage() {
  return (
    <PCLayout>
      <main className="min-h-screen bg-gray-50">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4">
          <SignalsList />
        </div>
      </main>
    </PCLayout>
  )
}
