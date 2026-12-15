/**
 * Terminal multi-timeframes.
 *
 *  Focus  : grand graphique (TF au choix) + miniatures des autres TF + tableau MTF
 *  Grille : les 5 TF côte à côte + synthèse MTF
 *
 * Raccourcis : 1-5 = timeframe · G = changer de disposition · F = plein écran
 */
import { memo, useCallback, useEffect, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useMarketStore, type Timeframe } from '../store/marketStore'
import { MTFTable, RsiBar, SignalDot, TrendBadge } from '../components/MtfTable'
import { useSettings, type ChartPrefs } from '../store/settingsStore'
import { TradingChart } from '../components/chart/TradingChart'
import { LivePrice } from '../components/ui/LivePrice'
import { formatPrice, TF_SHORT } from '../utils/format'
import { SymbolPicker } from '../components/ui/SymbolPicker'
import { use24hStats } from '../hooks/useMarketStats'

const TFS: Timeframe[] = ['1min', '5min', '15min', '30min', '1h']

// ── Carte graphique d'un TF ───────────────────────────────────────────────────
const ChartCard = memo(function ChartCard({
  tf, mini, active, onSelect, prefs,
}: { tf: Timeframe; mini?: boolean; active?: boolean; onSelect?: (tf: Timeframe) => void; prefs?: Partial<ChartPrefs> }) {
  const tfa = useMarketStore(s => s.analysis?.timeframes?.[tf])
  return (
    <div
      className={`surface-solid h-full flex flex-col overflow-hidden transition-all ${onSelect ? 'cursor-pointer hover:-translate-y-0.5' : ''}`}
      style={active ? { borderColor: 'color-mix(in srgb, var(--accent) 45%, transparent)' } : undefined}
      onClick={onSelect ? () => onSelect(tf) : undefined}
      role={onSelect ? 'button' : undefined}
      aria-label={onSelect ? `Afficher ${TF_SHORT[tf]} en grand` : undefined}
    >
      <div className="flex items-center justify-between gap-2 px-3 py-2" style={{ borderBottom: '1px solid var(--border-subtle)' }}>
        <span className="font-mono font-bold text-xs px-1.5 py-0.5 rounded-md"
          style={{ background: 'var(--bg-stat)', color: active ? 'var(--accent)' : 'var(--text-primary)' }}>
          {TF_SHORT[tf]}
        </span>
        <div className="flex items-center gap-3 min-w-0">
          <TrendBadge tf={tfa} compact={mini} />
          {!mini && <RsiBar value={tfa?.indicators.rsi14} />}
          <SignalDot tf={tfa} />
        </div>
      </div>
      <div className={mini ? 'h-36 xl:h-auto xl:flex-1 xl:min-h-0' : 'flex-1 min-h-[260px]'}>
        <TradingChart timeframe={tf} mini={mini} prefs={prefs} />
      </div>
    </div>
  )
})

// ── Barre d'outils ────────────────────────────────────────────────────────────
const TOGGLES: { key: keyof ChartPrefs; label: string }[] = [
  { key: 'ema', label: 'EMA' },
  { key: 'bollinger', label: 'BB' },
  { key: 'rsi', label: 'RSI' },
  { key: 'supportResistance', label: 'S/R' },
  { key: 'tradeLevels', label: 'TP/SL' },
  { key: 'fvg', label: 'FVG' },
]

function SignalPill() {
  const sig = useMarketStore(s => s.analysis?.signal)
  if (!sig) return null
  const isBuy = sig.type === 'BUY'
  const isSell = sig.type === 'SELL'
  const color = isBuy ? 'var(--color-up)' : isSell ? 'var(--color-down)' : 'var(--text-muted)'
  return (
    <span className="inline-flex items-center gap-2 rounded-xl px-3 py-1.5 text-xs font-bold"
      style={{ color, background: `color-mix(in srgb, ${color} 12%, transparent)`, border: `1px solid color-mix(in srgb, ${color} 30%, transparent)` }}>
      {isBuy ? 'ACHAT' : isSell ? 'VENTE' : sig.type === 'WAIT' ? 'ATTENDRE' : 'NEUTRE'}
      <span className="font-mono opacity-80">{sig.confidence}%</span>
    </span>
  )
}

// ── Vue ───────────────────────────────────────────────────────────────────────
export function TerminalView() {
  const { layout, setLayout, tf, setTf, chart, setChart } = useSettings(useShallow(s => ({
    layout: s.terminalLayout, setLayout: s.setTerminalLayout,
    tf: s.terminalTimeframe, setTf: s.setTerminalTimeframe,
    chart: s.chart, setChart: s.setChart,
  })))
  const stats = use24hStats()
  const rootRef = useRef<HTMLDivElement>(null)
  const [isFull, setIsFull] = useState(false)

  const toggleFull = useCallback(() => {
    if (!document.fullscreenElement) rootRef.current?.requestFullscreen?.().catch(() => {})
    else document.exitFullscreen?.().catch(() => {})
  }, [])

  useEffect(() => {
    const onFs = () => setIsFull(document.fullscreenElement === rootRef.current)
    document.addEventListener('fullscreenchange', onFs)
    return () => document.removeEventListener('fullscreenchange', onFs)
  }, [])

  // Raccourcis clavier
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (e.ctrlKey || e.metaKey || e.altKey || t.closest('input, textarea, select, [contenteditable]')) return
      const n = Number(e.key)
      if (n >= 1 && n <= TFS.length) { setTf(TFS[n - 1]); return }
      if (e.key === 'g' || e.key === 'G') setLayout(layout === 'focus' ? 'grid' : 'focus')
      if (e.key === 'f' || e.key === 'F') toggleFull()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [layout, setLayout, setTf, toggleFull])

  const others = TFS.filter(t => t !== tf)

  return (
    <div ref={rootRef} className={`space-y-4 ${isFull ? 'p-4 overflow-auto app-bg' : ''}`}>

      {/* ── En-tête : actif, prix, stats 24h, signal ── */}
      <div className="surface-solid px-4 py-3 flex flex-wrap items-center gap-x-6 gap-y-3">
        <SymbolPicker />
        <LivePrice size={26} />
        {stats && (
          <div className="flex items-center gap-5 text-xs">
            <div>
              <p className="stat-label">24h</p>
              <p className="font-mono font-semibold tabular-nums" style={{ color: stats.pct >= 0 ? 'var(--color-up)' : 'var(--color-down)' }}>
                {stats.pct >= 0 ? '+' : ''}{stats.pct.toFixed(2)}%
              </p>
            </div>
            <div className="hidden sm:block">
              <p className="stat-label">Haut 24h</p>
              <p className="font-mono font-semibold tabular-nums" style={{ color: 'var(--text-primary)' }}>{formatPrice(stats.high)}</p>
            </div>
            <div className="hidden sm:block">
              <p className="stat-label">Bas 24h</p>
              <p className="font-mono font-semibold tabular-nums" style={{ color: 'var(--text-primary)' }}>{formatPrice(stats.low)}</p>
            </div>
          </div>
        )}
        <div className="flex-1" />
        <SignalPill />
      </div>

      {/* ── Barre d'outils ── */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="seg" role="group" aria-label="Timeframe">
          {TFS.map((t, i) => (
            <button key={t} aria-pressed={t === tf} onClick={() => setTf(t)} title={`Raccourci : ${i + 1}`}>{TF_SHORT[t]}</button>
          ))}
        </div>
        <div className="seg" role="group" aria-label="Disposition">
          <button aria-pressed={layout === 'focus'} onClick={() => setLayout('focus')}>Focus</button>
          <button aria-pressed={layout === 'grid'} onClick={() => setLayout('grid')}>Grille</button>
        </div>
        <div className="seg" role="group" aria-label="Indicateurs">
          {TOGGLES.map(o => (
            <button key={o.key} aria-pressed={chart[o.key]} onClick={() => setChart({ [o.key]: !chart[o.key] })}>{o.label}</button>
          ))}
        </div>
        <div className="flex-1" />
        <div className="hidden lg:flex items-center gap-1.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
          <span className="kbd">1</span>–<span className="kbd">5</span> TF
          <span className="kbd ml-2">G</span> disposition
          <span className="kbd ml-2">F</span> plein écran
        </div>
        <button className="btn py-1.5 px-3 text-xs" onClick={toggleFull} aria-label="Plein écran">
          {isFull ? 'Quitter' : 'Plein écran'}
        </button>
      </div>

      {/* ── Graphiques ── */}
      {layout === 'focus' ? (
        <div className={`grid grid-cols-1 xl:grid-cols-4 gap-4 ${isFull ? 'xl:h-[calc(100vh-260px)]' : 'xl:h-[640px]'}`}>
          <div className="xl:col-span-3 h-[460px] md:h-[540px] xl:h-full">
            <ChartCard tf={tf} active />
          </div>
          <div className="grid grid-cols-2 xl:grid-cols-1 xl:grid-rows-4 gap-3 xl:h-full">
            {others.map(t => <ChartCard key={t} tf={t} mini onSelect={setTf} />)}
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {TFS.map(t => (
            <div key={t} className="h-[320px] flex flex-col">
              <ChartCard tf={t} active={t === tf} onSelect={setTf} prefs={{ rsi: false }} />
            </div>
          ))}
          <div className="h-[320px] overflow-auto"><MTFTable onSelect={setTf} active={tf} /></div>
        </div>
      )}

      {layout === 'focus' && <MTFTable onSelect={setTf} active={tf} />}
    </div>
  )
}
