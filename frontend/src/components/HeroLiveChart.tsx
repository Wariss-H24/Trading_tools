/**
 * Carte « marché en direct » de la page d'accueil (remplace l'image statique).
 * Bougies M1 de l'actif courant, prix live, signal de l'algo et alignement MTF.
 */
import { useMemo, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useMarketStore, type OHLCCandle, type Timeframe } from '../store/marketStore'
import { assetLabel } from '../utils/assets'
import { TF_SHORT } from '../utils/format'

const UP = '#4edea3'
const DOWN = '#f2546b'
const MUTED = '#6b7a72'
const W = 560
const H = 250
const PAD = { top: 14, right: 64, bottom: 14, left: 8 }
const N = 48
const TFS: Timeframe[] = ['1min', '5min', '15min', '30min', '1h']

const fmt = (p: number) => p.toFixed(p > 100 ? 2 : 4)

export function HeroLiveChart() {
  const { symbol, candles1, candles5, tick, analysis, isConnected } = useMarketStore(useShallow(s => ({
    symbol: s.currentSymbol,
    candles1: s.candles['1min'],
    candles5: s.candles['5min'],
    tick: s.currentTick,
    analysis: s.analysis,
    isConnected: s.isConnected,
  })))
  const [hover, setHover] = useState<number | null>(null)

  const source = candles1.length >= 10 ? candles1 : candles5
  const tfLabel = source === candles1 ? 'M1' : 'M5'

  const chart = useMemo(() => {
    const data: OHLCCandle[] = source.slice(-N)
    if (data.length < 2) return null
    const lo = Math.min(...data.map(c => c.low))
    const hi = Math.max(...data.map(c => c.high))
    const span = hi - lo || 1
    const innerW = W - PAD.left - PAD.right
    const innerH = H - PAD.top - PAD.bottom
    const slot = innerW / N
    const body = Math.max(2, slot * 0.6)
    const y = (v: number) => PAD.top + (1 - (v - lo) / span) * innerH
    const x = (i: number) => PAD.left + (N - data.length + i) * slot + slot / 2
    return { data, lo, hi, y, x, slot, body }
  }, [source])

  const last = chart?.data[chart.data.length - 1]
  const first = chart?.data[0]
  const price = tick?.price ?? last?.close ?? null
  const change = price != null && first ? ((price - first.open) / first.open) * 100 : null
  const up = (change ?? 0) >= 0

  const sig = analysis?.signal
  const sigColor = sig?.type === 'BUY' ? UP : sig?.type === 'SELL' ? DOWN : '#fbbf24'
  const sigLabel = sig?.type === 'BUY' ? 'ACHAT' : sig?.type === 'SELL' ? 'VENTE' : 'ATTENTE'
  const hovered = hover != null && chart ? chart.data[hover] : null

  return (
    <div className="rounded-[1.9rem] p-5 select-none" style={{ background: 'rgba(14,17,16,0.92)' }}>
      {/* En-tête : actif + prix live */}
      <div className="flex items-start justify-between gap-4 mb-3">
        <div>
          <div className="flex items-center gap-2">
            <span className="relative flex w-2 h-2">
              {isConnected && <span className="absolute inline-flex w-full h-full rounded-full opacity-60 animate-ping" style={{ background: UP }} />}
              <span className="relative inline-flex w-2 h-2 rounded-full" style={{ background: isConnected ? UP : MUTED }} />
            </span>
            <span style={{ color: '#bbcabf', fontFamily: 'JetBrains Mono, monospace', fontSize: 11, letterSpacing: '0.08em' }}>
              {isConnected ? 'EN DIRECT' : 'CONNEXION…'} · {tfLabel}
            </span>
          </div>
          <p className="mt-1" style={{ color: '#e5e2e1', fontWeight: 700, fontSize: 18 }}>{assetLabel(symbol)}</p>
        </div>
        <div className="text-right">
          <p style={{ color: '#e5e2e1', fontFamily: 'JetBrains Mono, monospace', fontWeight: 700, fontSize: 24, lineHeight: 1.1 }}>
            {price != null ? fmt(price) : '—'}
          </p>
          {change != null && (
            <p style={{ color: up ? UP : DOWN, fontFamily: 'JetBrains Mono, monospace', fontSize: 12 }}>
              {up ? '▲' : '▼'} {up ? '+' : ''}{change.toFixed(2)} % <span style={{ color: MUTED }}>({chart?.data.length} bougies)</span>
            </p>
          )}
        </div>
      </div>

      {/* Graphique en bougies */}
      <div className="relative rounded-2xl overflow-hidden" style={{ background: 'rgba(255,255,255,0.02)', border: '1px solid rgba(255,255,255,0.05)' }}>
        {chart ? (
          <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto block" role="img"
            aria-label={`Bougies ${tfLabel} de ${assetLabel(symbol)}, dernier prix ${price != null ? fmt(price) : 'inconnu'}`}
            onMouseLeave={() => setHover(null)}>
            {/* Grille discrète + échelle de prix */}
            {[0, 0.25, 0.5, 0.75, 1].map(f => {
              const v = chart.lo + (chart.hi - chart.lo) * f
              const yy = chart.y(v)
              return (
                <g key={f}>
                  <line x1={PAD.left} x2={W - PAD.right} y1={yy} y2={yy} stroke="rgba(255,255,255,0.05)" strokeWidth={1} />
                  <text x={W - PAD.right + 6} y={yy + 3} fill={MUTED} fontSize={10} fontFamily="JetBrains Mono, monospace">{fmt(v)}</text>
                </g>
              )
            })}

            {/* Bougies */}
            {chart.data.map((c, i) => {
              const col = c.close >= c.open ? UP : DOWN
              const cx = chart.x(i)
              const top = chart.y(Math.max(c.open, c.close))
              const bh = Math.max(1.5, chart.y(Math.min(c.open, c.close)) - top)
              return (
                <g key={c.time} opacity={hover == null || hover === i ? 1 : 0.55}>
                  <line x1={cx} x2={cx} y1={chart.y(c.high)} y2={chart.y(c.low)} stroke={col} strokeWidth={1} />
                  <rect x={cx - chart.body / 2} y={top} width={chart.body} height={bh} rx={1} fill={col} />
                  {/* Zone de survol plus large que la bougie */}
                  <rect x={cx - chart.slot / 2} y={0} width={chart.slot} height={H} fill="transparent" onMouseEnter={() => setHover(i)} />
                </g>
              )
            })}

            {/* Ligne du prix courant */}
            {price != null && price >= chart.lo && price <= chart.hi && (
              <g>
                <line x1={PAD.left} x2={W - PAD.right} y1={chart.y(price)} y2={chart.y(price)} stroke={up ? UP : DOWN} strokeWidth={1} strokeDasharray="3 4" opacity={0.7} />
                <rect x={W - PAD.right + 2} y={chart.y(price) - 9} width={PAD.right - 4} height={18} rx={4} fill={up ? UP : DOWN} />
                <text x={W - PAD.right / 2} y={chart.y(price) + 4} textAnchor="middle" fill="#04130c" fontSize={10.5} fontWeight={700} fontFamily="JetBrains Mono, monospace">{fmt(price)}</text>
              </g>
            )}
          </svg>
        ) : (
          <div className="flex items-center justify-center gap-2" style={{ aspectRatio: `${W} / ${H}`, color: MUTED, fontSize: 13 }}>
            <span className="w-3 h-3 border-2 border-emerald-400/60 border-t-transparent rounded-full animate-spin" />
            Chargement du marché…
          </div>
        )}

        {/* Infobulle OHLC */}
        {hovered && (
          <div className="absolute top-2 left-2 rounded-lg px-2.5 py-1.5 pointer-events-none"
            style={{ background: 'rgba(10,12,11,0.92)', border: '1px solid rgba(255,255,255,0.1)', fontFamily: 'JetBrains Mono, monospace', fontSize: 11, color: '#bbcabf' }}>
            <span style={{ color: '#e5e2e1' }}>{new Date(hovered.time * 1000).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}</span>
            {' '}O {fmt(hovered.open)} · H {fmt(hovered.high)} · B {fmt(hovered.low)} · C{' '}
            <span style={{ color: hovered.close >= hovered.open ? UP : DOWN }}>{fmt(hovered.close)}</span>
          </div>
        )}
      </div>

      {/* Pied : signal de l'algo + alignement multi-timeframes */}
      <div className="grid grid-cols-2 gap-3 mt-3">
        <div className="rounded-xl px-3 py-2.5" style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.06)' }}>
          <p style={{ color: MUTED, fontSize: 10, letterSpacing: '0.1em', fontWeight: 700 }}>SIGNAL DE L'ALGO</p>
          <div className="flex items-center justify-between mt-1">
            <span style={{ color: sig ? sigColor : MUTED, fontWeight: 800, fontSize: 15 }}>{sig ? sigLabel : '—'}</span>
            <span style={{ color: '#e5e2e1', fontFamily: 'JetBrains Mono, monospace', fontSize: 13 }}>{sig && sig.confidence > 0 ? `${Math.round(sig.confidence)} %` : <span style={{ color: MUTED, fontSize: 11 }}>marché observé</span>}</span>
          </div>
          <div className="mt-1.5 rounded-full overflow-hidden" style={{ height: 4, background: 'rgba(255,255,255,0.07)' }}>
            <div className="h-full rounded-full" style={{ width: `${sig?.confidence ?? 0}%`, background: sigColor, transition: 'width 0.6s ease' }} />
          </div>
        </div>
        <div className="rounded-xl px-3 py-2.5" style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.06)' }}>
          <p style={{ color: MUTED, fontSize: 10, letterSpacing: '0.1em', fontWeight: 700 }}>TENDANCE PAR TIMEFRAME</p>
          <div className="flex items-center justify-between mt-1.5">
            {TFS.map(tf => {
              const d = analysis?.timeframes[tf]?.trend.direction
              const col = d === 'up' ? UP : d === 'down' ? DOWN : MUTED
              return (
                <span key={tf} className="flex flex-col items-center gap-0.5" title={analysis?.timeframes[tf]?.trend.label}>
                  <span style={{ color: col, fontSize: 11 }}>{d === 'up' ? '▲' : d === 'down' ? '▼' : '■'}</span>
                  <span style={{ color: '#bbcabf', fontFamily: 'JetBrains Mono, monospace', fontSize: 10 }}>{TF_SHORT[tf]}</span>
                </span>
              )
            })}
          </div>
        </div>
      </div>
    </div>
  )
}
