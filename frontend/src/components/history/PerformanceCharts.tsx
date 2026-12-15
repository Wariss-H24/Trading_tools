/**
 * Performance des signaux (journal) :
 *  - Courbe d'équité cumulée en R (une série → pas de légende ; réticule + infobulle)
 *  - Taux de réussite par heure de la journée (barres ; heures à faible n estompées)
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import type { JournalTrade } from '../../hooks/useJournal'
import { API_URL } from '../../utils/api'

const MIN_N = 3  // échantillon minimal pour colorer pleinement une heure

function useClosedSignals() {
  const [trades, setTrades] = useState<JournalTrade[] | null>(null)
  useEffect(() => {
    let alive = true
    const load = () =>
      fetch(`${API_URL}/journal/trades?kind=signal&limit=2000`)
        .then(r => r.json())
        .then(d => { if (alive) setTrades((d.trades ?? []).filter((t: JournalTrade) => t.status !== 'OPEN' && t.r_multiple != null)) })
        .catch(() => alive && setTrades([]))
    load()
    const t = setInterval(load, 60_000)
    return () => { alive = false; clearInterval(t) }
  }, [])
  return trades
}

// ── Courbe d'équité ───────────────────────────────────────────────────────────
function EquityCurve({ trades }: { trades: JournalTrade[] }) {
  const points = useMemo(() => {
    const sorted = [...trades].sort((a, b) => (a.closed_ts ?? 0) - (b.closed_ts ?? 0))
    let cum = 0
    return sorted.map(t => { cum += t.r_multiple ?? 0; return { ts: t.closed_ts ?? t.opened_ts, r: t.r_multiple ?? 0, cum } })
  }, [trades])
  const [hover, setHover] = useState<number | null>(null)
  const svgRef = useRef<SVGSVGElement>(null)

  const W = 720, H = 220, P = { l: 44, r: 12, t: 12, b: 24 }
  const vals = [0, ...points.map(p => p.cum)]
  const min = Math.min(...vals), max = Math.max(...vals)
  const span = max - min || 1
  const x = (i: number) => P.l + (points.length <= 1 ? 0 : (i / (points.length - 1)) * (W - P.l - P.r))
  const y = (v: number) => P.t + (1 - (v - min) / span) * (H - P.t - P.b)
  const path = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.cum).toFixed(1)}`).join(' ')
  const last = points[points.length - 1]
  const lineColor = (last?.cum ?? 0) >= 0 ? 'var(--color-up)' : 'var(--color-down)'
  const ticks = [max, (max + min) / 2, min]

  const onMove = (e: React.MouseEvent) => {
    const rect = svgRef.current?.getBoundingClientRect()
    if (!rect || !points.length) return
    const px = ((e.clientX - rect.left) / rect.width) * W
    const i = Math.round(((px - P.l) / (W - P.l - P.r)) * (points.length - 1))
    setHover(Math.max(0, Math.min(points.length - 1, i)))
  }
  const hp = hover != null ? points[hover] : null

  return (
    <div className="relative">
      <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img"
        aria-label={`Équité cumulée : ${last ? last.cum.toFixed(2) : 0} R sur ${points.length} trades`}
        onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
        {ticks.map((v, i) => (
          <g key={i}>
            <line x1={P.l} x2={W - P.r} y1={y(v)} y2={y(v)} stroke="var(--border-subtle)" strokeWidth="1" />
            <text x={P.l - 6} y={y(v) + 3} textAnchor="end" fontSize="10" fill="var(--text-muted)" className="font-mono">{v.toFixed(1)}R</text>
          </g>
        ))}
        <line x1={P.l} x2={W - P.r} y1={y(0)} y2={y(0)} stroke="var(--border-strong)" strokeWidth="1" strokeDasharray="3 3" />
        <path d={path} fill="none" stroke={lineColor} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
        {hp && hover != null && (
          <g>
            <line x1={x(hover)} x2={x(hover)} y1={P.t} y2={H - P.b} stroke="var(--border-strong)" strokeWidth="1" />
            <circle cx={x(hover)} cy={y(hp.cum)} r="4.5" fill={lineColor} stroke="var(--bg-surface-solid)" strokeWidth="2" />
          </g>
        )}
        <text x={P.l} y={H - 6} fontSize="10" fill="var(--text-muted)">Trade 1</text>
        <text x={W - P.r} y={H - 6} fontSize="10" fill="var(--text-muted)" textAnchor="end">Trade {points.length}</text>
      </svg>
      {hp && hover != null && (
        <div className="pointer-events-none absolute top-1 surface-raised px-3 py-2 text-xs"
          style={{ left: `${(x(hover) / W) * 100}%`, transform: `translateX(${hover > points.length / 2 ? '-105%' : '5%'})` }}>
          <p className="font-semibold" style={{ color: 'var(--text-primary)' }}>Trade {hover + 1} · {new Date(hp.ts * 1000).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</p>
          <p style={{ color: 'var(--text-secondary)' }}>Résultat <span className="font-mono">{hp.r >= 0 ? '+' : ''}{hp.r.toFixed(2)}R</span></p>
          <p style={{ color: 'var(--text-secondary)' }}>Cumul <span className="font-mono">{hp.cum >= 0 ? '+' : ''}{hp.cum.toFixed(2)}R</span></p>
        </div>
      )}
    </div>
  )
}

// ── Réussite par heure ────────────────────────────────────────────────────────
function HourlyWinRate({ trades }: { trades: JournalTrade[] }) {
  const hours = useMemo(() => {
    const h = Array.from({ length: 24 }, () => ({ n: 0, win: 0 }))
    for (const t of trades) {
      const hr = new Date(t.opened_ts * 1000).getHours()
      h[hr].n++
      if ((t.r_multiple ?? 0) > 0) h[hr].win++
    }
    return h.map((v, i) => ({ hour: i, n: v.n, rate: v.n ? (v.win / v.n) * 100 : 0 }))
  }, [trades])
  const [hover, setHover] = useState<number | null>(null)
  const W = 440, H = 200, P = { l: 34, r: 6, t: 10, b: 22 }
  const bw = (W - P.l - P.r) / 24
  const y = (v: number) => P.t + (1 - v / 100) * (H - P.t - P.b)
  const hh = hover != null ? hours[hover] : null

  return (
    <div className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label="Taux de réussite par heure d'ouverture">
        {[0, 50, 100].map(v => (
          <g key={v}>
            <line x1={P.l} x2={W - P.r} y1={y(v)} y2={y(v)} stroke={v === 50 ? 'var(--border-strong)' : 'var(--border-subtle)'} strokeDasharray={v === 50 ? '3 3' : undefined} />
            <text x={P.l - 6} y={y(v) + 3} textAnchor="end" fontSize="10" fill="var(--text-muted)">{v}%</text>
          </g>
        ))}
        {hours.map(h => {
          const x0 = P.l + h.hour * bw + 1   // 2px d'espace entre barres
          const w = bw - 2
          const top = y(h.rate)
          const height = Math.max(0, y(0) - top)
          const r = Math.min(4, w / 2, height)
          const strong = h.n >= MIN_N
          return (
            <g key={h.hour} onMouseEnter={() => setHover(h.hour)} onMouseLeave={() => setHover(null)}>
              {/* zone de survol plus grande que la barre */}
              <rect x={P.l + h.hour * bw} y={P.t} width={bw} height={H - P.t - P.b} fill="transparent" />
              {h.n > 0 && (
                <path
                  d={`M${x0},${y(0)} V${top + r} Q${x0},${top} ${x0 + r},${top} H${x0 + w - r} Q${x0 + w},${top} ${x0 + w},${top + r} V${y(0)} Z`}
                  fill="var(--accent)" opacity={strong ? (hover === h.hour ? 1 : 0.85) : 0.3} />
              )}
              {h.hour % 3 === 0 && (
                <text x={P.l + h.hour * bw + bw / 2} y={H - 6} textAnchor="middle" fontSize="10" fill="var(--text-muted)">{h.hour}h</text>
              )}
            </g>
          )
        })}
      </svg>
      {hh && hover != null && (
        <div className="pointer-events-none absolute top-0 surface-raised px-3 py-2 text-xs"
          style={{ left: `${((P.l + hover * bw + bw / 2) / W) * 100}%`, transform: `translateX(${hover > 12 ? '-105%' : '5%'})` }}>
          <p className="font-semibold" style={{ color: 'var(--text-primary)' }}>{hh.hour}h – {hh.hour + 1}h</p>
          <p style={{ color: 'var(--text-secondary)' }}>{hh.n ? `${hh.rate.toFixed(0)} % gagnants · ${hh.n} trade${hh.n > 1 ? 's' : ''}` : 'Aucun trade'}</p>
          {hh.n > 0 && hh.n < MIN_N && <p style={{ color: 'var(--text-muted)' }}>Échantillon trop faible</p>}
        </div>
      )}
    </div>
  )
}

export function PerformanceCharts() {
  const trades = useClosedSignals()
  if (trades === null) {
    return <div className="surface-solid h-48 animate-pulse" />
  }
  if (trades.length < 2) {
    return (
      <div className="surface-solid p-6 text-center">
        <p className="section-label mb-2">Performance</p>
        <p className="text-sm" style={{ color: 'var(--text-muted)' }}>
          La courbe d'équité et la réussite par heure apparaîtront après au moins 2 signaux clôturés ({trades.length} pour l'instant).
        </p>
      </div>
    )
  }
  const total = trades.reduce((s, t) => s + (t.r_multiple ?? 0), 0)
  return (
    <div className="grid grid-cols-1 xl:grid-cols-5 gap-4">
      <div className="surface-solid p-5 xl:col-span-3">
        <div className="flex items-baseline justify-between mb-3">
          <p className="section-label">Équité cumulée (R)</p>
          <p className="font-mono text-sm font-bold" style={{ color: 'var(--text-primary)' }}>{total >= 0 ? '+' : ''}{total.toFixed(2)}R · {trades.length} trades</p>
        </div>
        <EquityCurve trades={trades} />
      </div>
      <div className="surface-solid p-5 xl:col-span-2">
        <div className="flex items-baseline justify-between mb-3">
          <p className="section-label">Réussite par heure d'ouverture</p>
          <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>estompé : &lt; {MIN_N} trades</p>
        </div>
        <HourlyWinRate trades={trades} />
      </div>
    </div>
  )
}
