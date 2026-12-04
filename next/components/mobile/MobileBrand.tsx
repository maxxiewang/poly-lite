import Link from 'next/link'

export function MobileBrand() {
  return (
    <Link href="/m" className="mobile-brand inline-flex items-center gap-1.5" aria-label="Polylite 首页">
      <span className="terminal-mark" aria-hidden="true" />
      <span className="mobile-wordmark">Polylite</span>
    </Link>
  )
}
