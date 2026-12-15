/**
 * Alertes de prix (persistées). Vérifiées à chaque tick de l'actif suivi.
 */
import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export interface PriceAlert {
  id: string
  symbol: string
  condition: 'above' | 'below'
  price: number
  note?: string
  createdAt: number
  triggeredAt: number | null
}

interface AlertsState {
  alerts: PriceAlert[]
  add: (a: Omit<PriceAlert, 'id' | 'createdAt' | 'triggeredAt'>) => void
  remove: (id: string) => void
  trigger: (id: string) => void
  rearm: (id: string) => void
  clearTriggered: () => void
}

export const useAlerts = create<AlertsState>()(
  persist(
    (set) => ({
      alerts: [],
      add: (a) => set((s) => ({
        alerts: [{ ...a, id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, createdAt: Date.now(), triggeredAt: null }, ...s.alerts].slice(0, 50),
      })),
      remove: (id) => set((s) => ({ alerts: s.alerts.filter(x => x.id !== id) })),
      trigger: (id) => set((s) => ({ alerts: s.alerts.map(x => x.id === id ? { ...x, triggeredAt: Date.now() } : x) })),
      rearm: (id) => set((s) => ({ alerts: s.alerts.map(x => x.id === id ? { ...x, triggeredAt: null } : x) })),
      clearTriggered: () => set((s) => ({ alerts: s.alerts.filter(x => !x.triggeredAt) })),
    }),
    { name: 'tt-alerts', version: 1 },
  ),
)
