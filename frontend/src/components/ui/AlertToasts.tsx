/**
 * Toasts in-app lors du déclenchement d'une alerte de prix.
 */
import { useEffect, useState } from 'react'
import { ALERT_EVENT } from '../../hooks/usePriceAlerts'

type Toast = { id: number; title: string; body: string }

export function AlertToasts() {
  const [toasts, setToasts] = useState<Toast[]>([])
  useEffect(() => {
    const on = (e: Event) => {
      const { title, body } = (e as CustomEvent<{ title: string; body: string }>).detail
      const id = Date.now() + Math.random()
      setToasts(t => [...t.slice(-2), { id, title, body }])
      setTimeout(() => setToasts(t => t.filter(x => x.id !== id)), 8000)
    }
    window.addEventListener(ALERT_EVENT, on)
    return () => window.removeEventListener(ALERT_EVENT, on)
  }, [])
  if (!toasts.length) return null
  return (
    <div className="fixed bottom-5 right-5 z-[200] space-y-2 w-80 max-w-[calc(100vw-2.5rem)]" role="status" aria-live="assertive">
      {toasts.map(t => (
        <div key={t.id} className="surface-raised p-4 flex gap-3" style={{ borderColor: 'color-mix(in srgb, var(--accent) 40%, transparent)' }}>
          <span className="text-lg leading-none" aria-hidden="true">🔔</span>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>{t.title}</p>
            <p className="text-xs whitespace-pre-line mt-0.5" style={{ color: 'var(--text-secondary)' }}>{t.body}</p>
          </div>
          <button className="text-sm leading-none self-start" style={{ color: 'var(--text-muted)' }} aria-label="Fermer"
            onClick={() => setToasts(x => x.filter(y => y.id !== t.id))}>×</button>
        </div>
      ))}
    </div>
  )
}
