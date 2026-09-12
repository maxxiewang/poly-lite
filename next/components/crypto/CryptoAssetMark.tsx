import { Bitcoin, Gem } from 'lucide-react'

type CryptoAssetMarkProps = {
  asset: string
  size?: 'sm' | 'md'
}

/** Small local mark: no remote icon request or image asset is needed. */
export function CryptoAssetMark({ asset, size = 'sm' }: CryptoAssetMarkProps) {
  const normalized = asset.trim().toUpperCase()
  const dimensions = size === 'md' ? 'h-5 w-5' : 'h-4 w-4'
  const glyphSize = size === 'md' ? 13 : 10
  if (normalized === 'BTC') {
    return <span aria-label="Bitcoin" title="Bitcoin" className={`inline-flex shrink-0 items-center justify-center rounded-full bg-[#f7931a] text-white shadow-sm ${dimensions}`}><Bitcoin size={glyphSize} strokeWidth={2.5} aria-hidden="true" /></span>
  }
  if (normalized === 'ETH') {
    return <span aria-label="Ethereum" title="Ethereum" className={`inline-flex shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-600 ring-1 ring-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:ring-slate-700 ${dimensions}`}><Gem size={glyphSize} strokeWidth={2.25} aria-hidden="true" /></span>
  }
  return null
}
