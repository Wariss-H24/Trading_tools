/**
 * Sélecteur d'actif compact (menu déroulant groupé par famille).
 * Le menu est rendu dans <body> (portail, position fixe) : il passe au-dessus
 * des cartes voisines et n'est pas rogné par un parent en overflow-hidden.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useMarketStore } from '../../store/marketStore'
import { ASSET_GROUPS, assetLabel, changeSymbol } from '../../utils/assets'
import { IconChevronDown } from '../Icon'

const MENU_WIDTH = 288 // w-72

export function SymbolPicker() {
  const current = useMarketStore(s => s.currentSymbol)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ top: number; left: number; maxH: number } | null>(null)

  // Position du menu sous le bouton, recalculée au scroll et au redimensionnement
  useLayoutEffect(() => {
    if (!open) return
    const place = () => {
      const r = ref.current?.getBoundingClientRect()
      if (!r) return
      const left = Math.max(8, Math.min(r.left, window.innerWidth - MENU_WIDTH - 8))
      const top = r.bottom + 8
      const maxH = Math.max(160, Math.min(window.innerHeight * 0.7, window.innerHeight - top - 12))
      setPos({ top, left, maxH })
    }
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => {
      const t = e.target as Node
      if (!ref.current?.contains(t) && !menuRef.current?.contains(t)) setOpen(false)
    }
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

      {open && pos && createPortal(
        <div ref={menuRef} role="listbox"
          className="fixed z-[1000] w-72 p-2 rounded-2xl surface-raised overflow-auto"
          style={{ top: pos.top, left: pos.left, maxHeight: pos.maxH }}>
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
        </div>,
        document.body,
      )}
    </div>
  )
}
