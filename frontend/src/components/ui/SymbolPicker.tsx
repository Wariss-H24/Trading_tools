/**
 * Sélecteur d'actif compact (menu déroulant groupé par famille).
 */
import { useEffect, useRef, useState } from 'react'
import { useMarketStore } from '../../store/marketStore'
import { ASSET_GROUPS, assetLabel, changeSymbol } from '../../utils/assets'
import { IconChevronDown } from '../Icon'

export function SymbolPicker() {
  const current = useMarketStore(s => s.currentSymbol)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc) }
  }, [open])

  const pick = async (symbol: string) => {
    setOpen(false)
    setBusy(true)
    try { await changeSymbol(symbol) } finally { setBusy(false) }
  }

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen(o => !o)}
        className="flex items-center gap-2 rounded-xl px-3 py-2 transition-colors"
        style={{ background: 'var(--bg-stat)', border: '1px solid var(--border-strong)', color: 'var(--text-primary)' }}
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <span className={`w-2 h-2 rounded-full ${busy ? 'animate-ping' : 'animate-pulse'}`} style={{ background: 'var(--accent)' }} />
        <span className="font-bold text-sm">{assetLabel(current)}</span>
        <span className="text-[11px] font-mono" style={{ color: 'var(--text-muted)' }}>{current}</span>
        <IconChevronDown size={14} />
      </button>

      {open && (
        <div role="listbox"
          className="absolute left-0 top-full mt-2 z-50 w-72 p-2 rounded-2xl surface-raised max-h-[70vh] overflow-auto">
          {ASSET_GROUPS.map(g => (
            <div key={g.label} className="mb-2 last:mb-0">
              <p className="section-label px-2 py-1.5">{g.label}</p>
              <div className="grid grid-cols-3 gap-1">
                {g.items.map(a => {
                  const active = a.symbol === current
                  return (
                    <button key={a.symbol} role="option" aria-selected={active} onClick={() => pick(a.symbol)}
                      className="rounded-lg px-2 py-1.5 text-xs font-semibold transition-colors text-left"
                      style={active
                        ? { background: 'color-mix(in srgb, var(--accent) 14%, transparent)', color: 'var(--accent)' }
                        : { color: 'var(--text-secondary)' }}
                      onMouseEnter={e => { if (!active) e.currentTarget.style.background = 'var(--bg-stat)' }}
                      onMouseLeave={e => { if (!active) e.currentTarget.style.background = 'transparent' }}
                    >
                      {a.label}
                    </button>
                  )
                })}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
