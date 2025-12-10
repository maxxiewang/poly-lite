import { EventDetail } from '@/components/events/EventDetail'
import { PCLayout } from '@/components/layout/PCLayout'

export default function EventPage({ params }: { params: { id: string } }) {
  return (
    <PCLayout>
      <main className="min-h-screen bg-gray-50">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4">
          <EventDetail eventId={params.id} />
        </div>
      </main>
    </PCLayout>
  )
}
