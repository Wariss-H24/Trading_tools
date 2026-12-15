/**
 * Gestion des alertes de prix de l'actif suivi.
 */
import { useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useMarketStore } from '../../store/marketStore'
import { useAlerts } from '../../store/alertsStore'
import { assetLabel } from '../../utils/assets'
import { formatPrice } from '../../utils/format'

export function PriceAlerts() {
  const { symbol, price } = useMarketStore(useShallow(s => ({ symbol: s.currentSymbol, price: s.currentTick?.price ?? null })))
  const { alerts, add, remove, rearm, clearTriggered } = useAlerts()
  const [value, setValue] = useState('')
  const [note, setNote] = useState('')

  const target = Number(value.replace(',', '.'))
  const valid = Number.isFinite(target) && target > 0
  const condition: 'above' | 'below' = price != null && target < price ? 'below' : 'above'

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!valid) return
    add({ symbol, condition, price: target, note: note.trim() || undefined })
    setValue('')
    setNote('')
  }

  const mine = alerts.filter(a => a.symbol === symbol)
  const others = alerts.filter(a => a.symbol !== symbol)
  const hasTriggered = alerts.some(a => a.triggeredAt)

  return (
    <div className="surface-solid p-5 space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <p className="section-label">Alertes de prix</p>
          <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>{assetLabel(symbol)} · notification + son au franchissement</p>
        </div>
        {hasTriggered && (
          <button className="text-xs font-semibold" style={{ color: 'var(--text-muted)' }} onClick={clearTriggered}>Effacer déclenchées</button>
        )}
      </div>

      <form onSubmit={submit} className="flex flex-wrap gap-2">
        <input inputMode="decimal" placeholder={price != null ? `ex. ${formatPrice(price)}` : 'Prix cible'}
          value={value} onChange={e => setValue(e.target.value)} aria-label="Prix cible"
          className="input-base flex-1 min-w-[140px] font-mono" />
        <input placeholder="Note (optionnel)" value={note} onChange={e => setNote(e.target.value)} aria-label="Note"
          className="input-base flex-1 min-w-[140px]" maxLength={60} />
        <button type="submit" className="btn btn-strong" disabled={!valid}>
          + {valid && price != null ? (condition === 'above' ? 'Au-dessus' : 'En dessous') : 'Ajouter'}
        </button>
      </form>

      {mine.length === 0 && others.length === 0 ? (
        <p className="text-sm text-center py-3" style={{ color: 'var(--text-muted)' }}>Aucune alerte. Saisissez un prix cible ci-dessus.</p>
      ) : (
        <ul className="space-y-1.5">
          {[...mine, ...others].map(a => {
            const done = !!a.triggeredAt
            const paused = a.symbol !== symbol
            const dist = price != null && !paused ? ((a.price - price) / price) * 100 : null
            return (
              <li key={a.id} className="flex items-center gap-3 rounded-xl px-3 py-2"
                style={{ background: 'var(--bg-stat)', border: '1px solid var(--border-base)', opacity: paused ? 0.6 : 1 }}>
                <span className="text-xs font-bold w-5 text-center" style={{ color: a.condition === 'above' ? 'var(--color-up)' : 'var(--color-down)' }}>
                  {a.condition === 'above' ? '▲' : '▼'}
                </span>
                <div className="flex-1 min-w-0">
                  <p className="font-mono text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                    {formatPrice(a.price)}
                    {paused && <span className="ml-2 text-[10px] font-sans font-semibold" style={{ color: 'var(--text-muted)' }}>{assetLabel(a.symbol)} · en pause</span>}
                  </p>
                  {a.note && <p className="text-[11px] truncate" style={{ color: 'var(--text-muted)' }}>{a.note}</p>}
                </div>
                {done ? (
                  <span className="chip chip-success">Déclenchée</span>
                ) : dist != null ? (
                  <span className="font-mono text-[11px] tabular-nums" style={{ color: 'var(--text-muted)' }}>{dist > 0 ? '+' : ''}{dist.toFixed(2)}%</span>
                ) : null}
                {done && <button className="text-xs font-semibold" style={{ color: 'var(--accent)' }} onClick={() => rearm(a.id)}>Réarmer</button>}
                <button className="text-sm leading-none px-1" style={{ color: 'var(--text-muted)' }} onClick={() => remove(a.id)} aria-label="Supprimer l'alerte">×</button>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
