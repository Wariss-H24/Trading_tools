/**
 * Surveille les alertes de prix de l'actif suivi à chaque tick.
 * Déclenchement : notification navigateur + son + toast in-app (événement).
 */
import { useEffect } from 'react'
import { useMarketStore } from '../store/marketStore'
import { useAlerts } from '../store/alertsStore'
import { playBeep } from './useNotifications'
import { formatPrice } from '../utils/format'
import { assetLabel } from '../utils/assets'

export const ALERT_EVENT = 'tt:price-alert'

export function usePriceAlerts() {
  useEffect(() => {
    // Abonnement direct au store : aucun rendu React par tick
    return useMarketStore.subscribe((state, prev) => {
      const tick = state.currentTick
      if (!tick || tick === prev.currentTick) return
      const { alerts, trigger } = useAlerts.getState()
      for (const a of alerts) {
        if (a.triggeredAt || a.symbol !== tick.symbol) continue
        const hit = a.condition === 'above' ? tick.price >= a.price : tick.price <= a.price
        if (!hit) continue
        trigger(a.id)
        const title = `Alerte prix — ${assetLabel(a.symbol)}`
        const body = `${a.condition === 'above' ? 'Au-dessus de' : 'En dessous de'} ${formatPrice(a.price)} · prix ${formatPrice(tick.price)}${a.note ? `\n${a.note}` : ''}`
        playBeep(a.condition === 'above' ? 'buy' : 'sell')
        if ('Notification' in window && Notification.permission === 'granted') {
          try { new Notification(title, { body, tag: `alert-${a.id}`, silent: true }) } catch { /* non supporté */ }
        }
        window.dispatchEvent(new CustomEvent(ALERT_EVENT, { detail: { title, body } }))
      }
    })
  }, [])
}
