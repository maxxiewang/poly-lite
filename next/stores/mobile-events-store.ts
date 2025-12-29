import { create } from 'zustand'

interface MobileEventsStore {
  hideStarted: boolean
  selectedSport: string
  setHideStarted: (value: boolean) => void
  setSelectedSport: (value: string) => void
  reset: () => void
}

export const useMobileEventsStore = create<MobileEventsStore>((set) => ({
  hideStarted: true,
  selectedSport: '',
  setHideStarted: (value) => set({ hideStarted: value }),
  setSelectedSport: (value) => set({ selectedSport: value }),
  reset: () => set({ hideStarted: true, selectedSport: '' }),
}))
