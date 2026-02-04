import { ProfileDetail } from '@/components/profiles/ProfileDetail'
import { PCLayout } from '@/components/layout/PCLayout'

export default function ProfileDetailPage({ params }: { params: { id: string } }) {
  return (
    <PCLayout>
      <main className="min-h-[calc(100vh-80px)] bg-gray-50 pt-20">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4">
          <ProfileDetail traderId={params.id} />
        </div>
      </main>
    </PCLayout>
  )
}
