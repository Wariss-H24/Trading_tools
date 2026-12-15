/**
 * Bandeau marché : actif, prix live, variation 24h, alignement MTF, signal.
 */
import { useShallow } from 'zustand/react/shallow'
import { useMarketStore, type Timeframe } from '../../store/marketStore'
import { use24hStats } from '../../hooks/useMarketStats'
import { formatPrice, TF_SHORT } from '../../utils/format'
import { LivePrice } from '../ui/LivePrice'
import { SymbolPicker } from '../ui/SymbolPicker'

const TFS: Timeframe[] = ['1min', '5min', '15min', '30min', '1h']

function Stat({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <div className="min-w-0">
      <p className="stat-label">{label}</p>
      <p className="font-mono text-sm font-semibold tabular-nums truncate" style={{ color: color ?? 'var(--text-primary)' }}>{value}</p>
    </div>
  )
}

/** 5 pastilles : direction du signal par timeframe */
export function MtfDots() {
  const tfs = useMarketStore(s => s.analysis?.timeframes)
  return (
    <div className="flex items-center gap-1.5" aria-label="Direction par timeframe">
      {TFS.map(tf => {
        const d = tfs?.[tf]?.signal.direction ?? 0
        const color = d > 0 ? 'var(--color-up)' : d < 0 ? 'var(--color-down)' : 'var(--text-faint)'
        return (
          <div key={tf} className="flex flex-col items-center gap-1" title={`${TF_SHORT[tf]} : ${d > 0 ? 'achat' : d < 0 ? 'vente' : 'neutre'}`}>
            <span className="w-7 h-1.5 rounded-full" style={{ background: color }} />
            <span className="text-[9px] font-mono font-semibold" style={{ color: 'var(--text-muted)' }}>{TF_SHORT[tf]}</span>
          </div>
        )
      })}
    </div>
  )
}

export function MarketHero() {
  const stats = use24hStats()
  const { signal, ticks } = useMarketStore(useShallow(s => ({ signal: s.analysis?.signal, ticks: s.ticks.length })))
  const isBuy = signal?.type === 'BUY'
  const isSell = signal?.type === 'SELL'
  const sigColor = isBuy ? 'var(--color-up)' : isSell ? 'var(--color-down)' : 'var(--text-muted)'
  const conf = signal?.confidence ?? 0

  return (
    <div className="surface-solid relative overflow-hidden">
      {/* Halo d'ambiance selon le signal */}
      <div className="pointer-events-none absolute -top-24 -right-24 w-72 h-72 rounded-full blur-3xl opacity-20"
        style={{ background: sigColor }} />

      <div className="relative p-5 grid grid-cols-1 lg:grid-cols-[1fr_auto] gap-5 items-center">
        <div className="space-y-4 min-w-0">
          <div className="flex flex-wrap items-center gap-3">
            <SymbolPicker />
            <span className="chip"><span className="w-1.5 h-1.5 rounded-full animate-pulse" style={{ background: 'var(--accent)' }} />Live · {ticks} ticks</span>
          </div>
          <div className="flex flex-wrap items-end gap-x-8 gap-y-3">
            <LivePrice size={40} />
            {stats && (
              <div className="grid grid-cols-3 gap-6">
                <Stat label="Variation 24h" value={`${stats.pct >= 0 ? '+' : ''}${stats.pct.toFixed(2)}%`}
                  color={stats.pct >= 0 ? 'var(--color-up)' : 'var(--color-down)'} />
                <Stat label="Haut 24h" value={formatPrice(stats.high)} />
                <Stat label="Bas 24h" value={formatPrice(stats.low)} />
              </div>
            )}
          </div>
        </div>

        {/* Signal + jauge de confiance */}
        <div className="flex items-center gap-5 lg:pl-6 lg:border-l" style={{ borderColor: 'var(--border-subtle)' }}>
          <ConfidenceRing value={conf} color={sigColor} />
          <div className="space-y-2">
            <p className="section-label">Signal global</p>
            <p className="text-xl font-extrabold tracking-tight" style={{ color: sigColor }}>
              {isBuy ? 'ACHAT' : isSell ? 'VENTE' : signal?.type === 'WAIT' ? 'ATTENDRE' : 'NEUTRE'}
            </p>
            <MtfDots />
          </div>
        </div>
      </div>
    </div>
  )
}

export function ConfidenceRing({ value, color, size = 76 }: { value: number; color: string; size?: number }) {
  const r = (size - 8) / 2
  const c = 2 * Math.PI * r
  const pct = Math.max(0, Math.min(100, value))
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }} role="img" aria-label={`Confiance ${pct} %`}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--border-base)" strokeWidth="6" />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth="6" strokeLinecap="round"
          strokeDasharray={c} strokeDashoffset={c * (1 - pct / 100)} style={{ transition: 'stroke-dashoffset .6s ease' }} />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="font-mono font-bold text-lg leading-none tabular-nums" style={{ color: 'var(--text-primary)' }}>{pct}</span>
        <span className="text-[9px] font-semibold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>conf.</span>
      </div>
    </div>
  )
}
