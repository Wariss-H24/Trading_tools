/**
 * Envoie le réglage des stratégies au backend (POST /settings/strategies) :
 *  - à chaque modification (après 400 ms sans changement),
 *  - à chaque (re)connexion WebSocket : un redémarrage du serveur (Render)
 *    remet les valeurs par défaut, on les ré-applique.
 * Monté une seule fois dans App.
 */
import { useEffect } from 'react'
import { create } from 'zustand'
import { useMarketStore } from '../store/marketStore'
import { useSettings, type StrategySettings } from '../store/settingsStore'
import { API_URL } from '../utils/api'

export type SyncStatus = 'idle' | 'saving' | 'saved' | 'error'

export const useStrategySyncStatus = create<{ status: SyncStatus; error: string | null }>(() => ({
  status: 'idle',
  error: null,
}))

async function pushStrategies(cfg: StrategySettings) {
  useStrategySyncStatus.setState({ status: 'saving', error: null })
  try {
    const res = await fetch(`${API_URL}/settings/strategies`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(cfg),
    })
    if (!res.ok) {
      const body = await res.json().catch(() => null)
      throw new Error(body?.detail ?? `HTTP ${res.status}`)
    }
    useStrategySyncStatus.setState({ status: 'saved', error: null })
  } catch (e) {
    useStrategySyncStatus.setState({
      status: 'error',
      error: e instanceof Error ? e.message : 'Serveur injoignable',
    })
  }
}

export function useStrategySync() {
  const strategies = useSettings(s => s.strategies)
  const isConnected = useMarketStore(s => s.isConnected)

  useEffect(() => {
    if (!isConnected) return
    const t = setTimeout(() => { void pushStrategies(strategies) }, 400)
    return () => clearTimeout(t)
  }, [strategies, isConnected])
}
