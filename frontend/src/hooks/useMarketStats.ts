/**
 * Statistiques dérivées des bougies (variation / haut / bas sur 24h via H1).
 */
import { useMemo } from 'react'
import { useMarketStore } from '../store/marketStore'

export interface Stats24h { change: number; pct: number; high: number; low: number }

export function use24hStats(): Stats24h | null {
  const h1 = useMarketStore(s => s.candles['1h'])
  const price = useMarketStore(s => s.currentTick?.price ?? null)
  return useMemo(() => {
    if (!h1.length) return null
    const win = h1.slice(-24)
    const open = win[0].open
    const last = price ?? win[win.length - 1].close
    let high = -Infinity
    let low = Infinity
    for (const c of win) { if (c.high > high) high = c.high; if (c.low < low) low = c.low }
    return { change: last - open, pct: ((last - open) / open) * 100, high: Math.max(high, last), low: Math.min(low, last) }
  }, [h1, price])
}
