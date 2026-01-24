import { create } from 'zustand'

interface MobileEventsStore {
  hideStarted: boolean
  onlyLive: boolean
  selectedSport: string
  setHideStarted: (value: boolean) => void
  setOnlyLive: (value: boolean) => void
  setSelectedSport: (value: string) => void
  reset: () => void
}

export const useMobileEventsStore = create<MobileEventsStore>((set) => ({
  hideStarted: true,
  onlyLive: false,
  selectedSport: '',
  setHideStarted: (value) => set({ hideStarted: value, onlyLive: false }),
  setOnlyLive: (value) => set({ onlyLive: value, hideStarted: false }),
  setSelectedSport: (value) => set({ selectedSport: value }),
  reset: () => set({ hideStarted: true, onlyLive: false, selectedSport: '' }),
}))
