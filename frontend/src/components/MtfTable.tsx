/**
 * Synthèse multi-timeframes (tableau) + petits indicateurs visuels partagés
 * (Terminal, Dashboard).
 */
import { useShallow } from 'zustand/react/shallow'
import { useMarketStore, type Timeframe, type TFAnalysis } from '../store/marketStore'
import { formatPrice, TF_SHORT } from '../utils/format'

const TFS: Timeframe[] = ['1min', '5min', '15min', '30min', '1h']

// ── Petits éléments visuels ───────────────────────────────────────────────────
export function TrendBadge({ tf, compact }: { tf?: TFAnalysis; compact?: boolean }) {
  const d = tf?.trend.direction
  const color = d === 'up' ? 'var(--color-up)' : d === 'down' ? 'var(--color-down)' : 'var(--text-muted)'
  const arrow = d === 'up' ? '▲' : d === 'down' ? '▼' : '■'
  return (
    <span className="inline-flex items-center gap-1 text-[11px] font-semibold" style={{ color }} title={tf?.trend.label}>
      <span className="text-[9px]">{arrow}</span>{!compact && (tf?.trend.label ?? '—')}
    </span>
  )
}

export function RsiBar({ value }: { value: number | null | undefined }) {
  if (value == null) return <span className="text-[11px]" style={{ color: 'var(--text-faint)' }}>—</span>
  const color = value >= 70 ? 'var(--color-down)' : value <= 30 ? 'var(--color-up)' : 'var(--text-secondary)'
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="relative h-1.5 w-12 rounded-full overflow-hidden" style={{ background: 'var(--bg-stat)' }}>
        <span className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${Math.min(100, value)}%`, background: color }} />
      </span>
      <span className="text-[11px] font-mono tabular-nums" style={{ color }}>{value.toFixed(0)}</span>
    </span>
  )
}

export function SignalDot({ tf }: { tf?: TFAnalysis }) {
  const d = tf?.signal.direction ?? 0
  const label = d > 0 ? 'Achat' : d < 0 ? 'Vente' : 'Neutre'
  const color = d > 0 ? 'var(--color-up)' : d < 0 ? 'var(--color-down)' : 'var(--text-muted)'
  return (
    <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold" style={{ color }}>
      <span className="w-1.5 h-1.5 rounded-full" style={{ background: color }} />{label}
      {tf && tf.signal.confidence > 0 && <span className="font-mono opacity-70">{tf.signal.confidence}%</span>}
    </span>
  )
}

// ── Tableau MTF ───────────────────────────────────────────────────────────────
export function MTFTable({ onSelect, active }: { onSelect: (tf: Timeframe) => void; active: Timeframe }) {
  const { timeframes, mtf } = useMarketStore(useShallow(s => ({ timeframes: s.analysis?.timeframes, mtf: s.analysis?.mtf })))
  return (
    <div className="surface-solid overflow-hidden">
      <div className="flex items-center justify-between px-4 py-3" style={{ borderBottom: '1px solid var(--border-subtle)' }}>
        <p className="section-label">Synthèse multi-timeframes</p>
        {mtf && (
          <div className="flex items-center gap-2 text-[11px] font-semibold">
            <span style={{ color: 'var(--color-up)' }}>{mtf.bull} ▲</span>
            <span style={{ color: 'var(--color-down)' }}>{mtf.bear} ▼</span>
            <span style={{ color: 'var(--text-muted)' }}>{mtf.neutral} ■</span>
            <span className="chip">Alignement {mtf.alignment}</span>
          </div>
        )}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-left">
          <thead>
            <tr className="text-[10px] uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
              <th className="px-4 py-2 font-semibold">TF</th>
              <th className="px-2 py-2 font-semibold">Tendance</th>
              <th className="px-2 py-2 font-semibold">RSI</th>
              <th className="px-2 py-2 font-semibold hidden sm:table-cell">MACD</th>
              <th className="px-2 py-2 font-semibold hidden md:table-cell">Volatilité</th>
              <th className="px-2 py-2 font-semibold hidden md:table-cell">S / R</th>
              <th className="px-4 py-2 font-semibold">Signal</th>
            </tr>
          </thead>
          <tbody>
            {TFS.map(tf => {
              const t = timeframes?.[tf]
              const h = t?.indicators.macd_histogram
              return (
                <tr key={tf} onClick={() => onSelect(tf)}
                  className="cursor-pointer transition-colors"
                  style={{
                    borderTop: '1px solid var(--border-subtle)',
                    background: tf === active ? 'color-mix(in srgb, var(--accent) 7%, transparent)' : undefined,
                  }}>
                  <td className="px-4 py-2.5 font-mono font-bold text-xs" style={{ color: tf === active ? 'var(--accent)' : 'var(--text-primary)' }}>{TF_SHORT[tf]}</td>
                  <td className="px-2 py-2.5"><TrendBadge tf={t} /></td>
                  <td className="px-2 py-2.5"><RsiBar value={t?.indicators.rsi14} /></td>
                  <td className="px-2 py-2.5 hidden sm:table-cell text-[11px] font-mono"
                    style={{ color: h == null ? 'var(--text-faint)' : h >= 0 ? 'var(--color-up)' : 'var(--color-down)' }}>
                    {h == null ? '—' : `${h >= 0 ? '+' : ''}${h.toFixed(3)}`}
                  </td>
                  <td className="px-2 py-2.5 hidden md:table-cell text-[11px]" style={{ color: 'var(--text-secondary)' }}>{t?.volatility.label ?? '—'}</td>
                  <td className="px-2 py-2.5 hidden md:table-cell text-[11px] font-mono" style={{ color: 'var(--text-muted)' }}>
                    {formatPrice(t?.indicators.support)} / {formatPrice(t?.indicators.resistance)}
                  </td>
                  <td className="px-4 py-2.5"><SignalDot tf={t} /></td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}

