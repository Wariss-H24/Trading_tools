/**
 * Graphique du Dashboard : TradingChart + sélection TF + indicateurs + lien Terminal.
 */
import { useShallow } from 'zustand/react/shallow'
import { useMarketStore, type Timeframe } from '../../store/marketStore'
import { useSettings, type ChartPrefs } from '../../store/settingsStore'
import { TF_SHORT } from '../../utils/format'
import { TradingChart } from '../chart/TradingChart'

const TFS: Timeframe[] = ['1min', '5min', '15min', '30min', '1h']
const TOGGLES: { key: keyof ChartPrefs; label: string }[] = [
  { key: 'ema', label: 'EMA' }, { key: 'bollinger', label: 'BB' }, { key: 'supportResistance', label: 'S/R' },
  { key: 'tradeLevels', label: 'TP/SL' }, { key: 'fvg', label: 'FVG' },
]

export function ChartPanel({ height = 440 }: { height?: number }) {
  const { tf, setTf, setView } = useMarketStore(useShallow(s => ({
    tf: s.activeTimeframe, setTf: s.setActiveTimeframe, setView: s.setCurrentView,
  })))
  const { chart, setChart } = useSettings(useShallow(s => ({ chart: s.chart, setChart: s.setChart })))
  const count = useMarketStore(s => s.candles[tf]?.length ?? 0)

  return (
    <div className="surface-solid overflow-hidden">
      <div className="flex flex-wrap items-center gap-2 px-4 py-3" style={{ borderBottom: '1px solid var(--border-subtle)' }}>
        <h3 className="font-semibold text-sm mr-1" style={{ color: 'var(--text-primary)' }}>Graphique</h3>
        <span className="text-xs" style={{ color: 'var(--text-muted)' }}>{count} bougies</span>
        <div className="flex-1" />
        <div className="seg" role="group" aria-label="Indicateurs">
          {TOGGLES.map(o => (
            <button key={o.key} aria-pressed={chart[o.key]} onClick={() => setChart({ [o.key]: !chart[o.key] })}>{o.label}</button>
          ))}
        </div>
        <div className="seg" role="group" aria-label="Timeframe">
          {TFS.map(t => <button key={t} aria-pressed={t === tf} onClick={() => setTf(t)}>{TF_SHORT[t]}</button>)}
        </div>
        <button className="btn py-1.5 px-3 text-xs" onClick={() => setView('terminal')}>Terminal →</button>
      </div>
      <div className="p-2">
        <TradingChart timeframe={tf} height={height} />
      </div>
    </div>
  )
}
