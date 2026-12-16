import { useEffect } from 'react'
import { useAccountStore } from '../store/accountStore'

const INTERVAL_MS = 15_000

/**
 * Rafraîchit le compte Deriv toutes les 15 s tant que l'onglet est visible,
 * et immédiatement au retour sur l'onglet. Arrêt si aucun token n'est configuré.
 * À monter une seule fois (App).
 */
export function useAccountPolling() {
  useEffect(() => {
    const { refresh } = useAccountStore.getState()
    let timer: ReturnType<typeof setInterval> | null = null

    const tick = () => {
      if (document.visibilityState !== 'visible') return
      if (useAccountStore.getState().status === 'not_configured') return
      void refresh()
    }
    const onVisible = () => { if (document.visibilityState === 'visible') tick() }

    void refresh()
    timer = setInterval(tick, INTERVAL_MS)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      if (timer) clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])
}
