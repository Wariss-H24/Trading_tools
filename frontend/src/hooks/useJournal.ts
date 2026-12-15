/**
 * Hook — données journal (stats + trades) depuis le backend.
 * Polling toutes les 30s, refresh manuel disponible.
 */
import { useCallback, useEffect, useState } from 'react'
import { API_URL } from '../utils/api'

export interface JournalTrade {
  id: number
  pair_id: number | null
  kind: 'signal' | 'control'
  symbol: string
  direction: 'BUY' | 'SELL'
  opened_ts: number
  entry: number
  tp: number
  sl: number
  expires_ts: number
  confidence: number | null
  strategies_agree: number | null
  status: 'OPEN' | 'TP' | 'SL' | 'EXPIRED'
  closed_ts: number | null
  exit_price: number | null
  r_multiple: number | null
}

export interface KindStats {
  n: number
  mean_r: number
  win_rate: number
  total_r: number
  max_dd: number
}

export interface JournalStats {
  open_signals: number
  total_closed: number
  warning: string | null
  by_asset: Record<string, { signal: KindStats; control: KindStats; outcomes: Record<string, number> }>
}

export interface FunnelData {
  analyses: number
  rejects: Record<string, number>
}

export function useJournal() {
  const [trades, setTrades]     = useState<JournalTrade[]>([])
  const [stats, setStats]       = useState<JournalStats | null>(null)
  const [funnel, setFunnel]     = useState<FunnelData | null>(null)
  const [loading, setLoading]   = useState(true)
  const [error, setError]       = useState<string | null>(null)
  const [filter, setFilter]     = useState<'all' | 'signal' | 'control'>('signal')
  const [symbol, setSymbol]     = useState<string>('all')

  const fetchAll = useCallback(async () => {
    try {
      const kindParam   = filter === 'all' ? '' : `&kind=${filter}`
      const symbolParam = symbol === 'all' ? '' : `&symbol=${symbol}`

      const [tradesRes, statsRes, funnelRes] = await Promise.all([
        fetch(`${API_URL}/journal/trades?limit=100${kindParam}${symbolParam}`),
        fetch(`${API_URL}/journal/stats`),
        fetch(`${API_URL}/journal/funnel`),
      ])

      if (tradesRes.ok) {
        const d = await tradesRes.json()
        setTrades(d.trades ?? [])
      }
      if (statsRes.ok) {
        setStats(await statsRes.json())
      }
      if (funnelRes.ok) {
        setFunnel(await funnelRes.json())
      }
      setError(null)
    } catch {
      setError('Backend non disponible')
    } finally {
      setLoading(false)
    }
  }, [filter, symbol])

  useEffect(() => {
    fetchAll()
    const id = setInterval(fetchAll, 30_000)
    return () => clearInterval(id)
  }, [fetchAll])

  return { trades, stats, funnel, loading, error, filter, setFilter, symbol, setSymbol, refresh: fetchAll }
}
