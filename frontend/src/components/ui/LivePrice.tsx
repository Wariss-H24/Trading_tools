/**
 * Prix live : flash vert/rouge à chaque variation + flèche de direction.
 */
import { memo, useEffect, useRef, useState } from 'react'
import { useMarketStore } from '../../store/marketStore'
import { formatPrice } from '../../utils/format'

export const LivePrice = memo(function LivePrice({ className = '', size = 28 }: { className?: string; size?: number }) {
  const price = useMarketStore(s => s.currentTick?.price ?? null)
  const prev = useRef<number | null>(null)
  const [dir, setDir] = useState<'up' | 'down' | null>(null)
  const [flashKey, setFlashKey] = useState(0)

  useEffect(() => {
    if (price == null) return
    if (prev.current != null && price !== prev.current) {
      setDir(price > prev.current ? 'up' : 'down')
      setFlashKey(k => k + 1)
    }
    prev.current = price
  }, [price])

  const color = dir === 'up' ? 'var(--color-up)' : dir === 'down' ? 'var(--color-down)' : 'var(--text-primary)'
  return (
    <span
      key={flashKey}
      className={`inline-flex items-center gap-1.5 rounded-lg px-1.5 -mx-1.5 font-mono font-bold tabular-nums leading-none ${dir ? `flash-${dir}` : ''} ${className}`}
      style={{ color, fontSize: size }}
      aria-live="polite"
    >
      {formatPrice(price)}
      {dir && (
        <svg width={size * 0.45} height={size * 0.45} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"
          style={{ transform: dir === 'down' ? 'rotate(180deg)' : undefined }}>
          <path d="M12 5l8 10H4z" />
        </svg>
      )}
    </span>
  )
})
