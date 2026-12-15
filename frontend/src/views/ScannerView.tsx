/**
 * Scanner multi-actifs : tendance / RSI / volatilité / score sur bougies M5.
 * Données : GET /market/scan (cache serveur 60 s). Rafraîchi toutes les 60 s.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useMarketStore } from '../store/marketStore'
import { API_URL } from '../utils/api'
import { changeSymbol } from '../utils/assets'
import { formatPrice } from '../utils/format'

interface ScanAsset {
  symbol: string
  label: string
  family: string
  price: number
  change_1h: number
  change_window: number
  rsi: number | null
  atr_pct: number | null
  trend: 'up' | 'down' | 'neutral'
  score: number
  direction: 'BUY' | 'SELL' | 'NEUTRAL'
  spark: number[]
}

type Family = 'all' | 'volatility' | 'boom' | 'crash' | 'step'
type Dir = 'all' | 'BUY' | 'SELL'
type SortKey = 'score' | 'change' | 'vol'

const FAMILIES: { key: Family; label: string }[] = [
  { key: 'all', label: 'Tous' }, { key: 'volatility', label: 'Volatility' },
  { key: 'boom', label: 'Boom' }, { key: 'crash', label: 'Crash' }, { key: 'step', label: 'Step' },
]

// ── Sparkline (1 série : pas de légende ; infobulle native avec les valeurs) ──
function Sparkline({ data, up, width = 120, height = 32 }: { data: number[]; up: boolean; width?: number; height?: number }) {
  if (data.length < 2) return null
  let min = Infinity, max = -Infinity
  for (const v of data) { if (v < min) min = v; if (v > max) max = v }
  const span = max - min || 1
  const pts = data.map((v, i) => `${(i / (data.length - 1)) * width},${height - 2 - ((v - min) / span) * (height - 4)}`).join(' ')
  const color = up ? 'var(--color-up)' : 'var(--color-down)'
  const last = data[data.length - 1]
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="overflow-visible" role="img"
      aria-label={`Prix M5 : min ${formatPrice(min)}, max ${formatPrice(max)}, dernier ${formatPrice(last)}`}>
      <title>{`Min ${formatPrice(min)} · Max ${formatPrice(max)} · Dernier ${formatPrice(last)}`}</title>
      <polyline points={pts} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={width} cy={height - 2 - ((last - min) / span) * (height - 4)} r="2.5" fill={color} />
    </svg>
  )
}

// ── Barre de score divergente : milieu neutre, -100 rouge ↔ +100 vert ─────────
function ScoreBar({ score }: { score: number }) {
  const s = Math.max(-100, Math.min(100, score))
  const color = s > 0 ? 'var(--color-up)' : s < 0 ? 'var(--color-down)' : 'var(--text-muted)'
  return (
    <div className="flex items-center gap-2" title={`Score ${s > 0 ? '+' : ''}${s} / 100`}>
      <div className="relative h-2 w-24 rounded-full" style={{ background: 'var(--bg-stat)' }}>
        <span className="absolute top-[-2px] bottom-[-2px] left-1/2 w-px" style={{ background: 'var(--border-strong)' }} />
        <span className="absolute top-0 bottom-0 rounded-full"
          style={{
            background: color,
            left: s >= 0 ? '50%' : `${50 + s / 2}%`,
            width: `${Math.abs(s) / 2}%`,
          }} />
      </div>
      <span className="font-mono text-xs tabular-nums w-9 text-right" style={{ color: 'var(--text-primary)' }}>
        {s > 0 ? '+' : ''}{s}
      </span>
    </div>
  )
}

function DirBadge({ d }: { d: ScanAsset['direction'] }) {
  const map = {
    BUY: { label: '▲ Achat', color: 'var(--color-up)' },
    SELL: { label: '▼ Vente', color: 'var(--color-down)' },
    NEUTRAL: { label: '■ Neutre', color: 'var(--text-muted)' },
  }[d]
  return (
    <span className="inline-flex items-center rounded-lg px-2 py-0.5 text-[11px] font-bold whitespace-nowrap"
      style={{ color: map.color, background: `color-mix(in srgb, ${map.color} 12%, transparent)` }}>
      {map.label}
    </span>
  )
}

function Pct({ v }: { v: number }) {
  return (
    <span className="font-mono text-xs tabular-nums" style={{ color: v > 0 ? 'var(--color-up)' : v < 0 ? 'var(--color-down)' : 'var(--text-muted)' }}>
      {v > 0 ? '+' : ''}{v.toFixed(2)}%
    </span>
  )
}

// ── Vue ───────────────────────────────────────────────────────────────────────
export function ScannerView() {
  const current = useMarketStore(s => s.currentSymbol)
  const setView = useMarketStore(s => s.setCurrentView)
  const [assets, setAssets] = useState<ScanAsset[]>([])
  const [at, setAt] = useState<number | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(false)
  const [family, setFamily] = useState<Family>('all')
  const [dir, setDir] = useState<Dir>('all')
  const [sort, setSort] = useState<SortKey>('score')
  const [opening, setOpening] = useState<string | null>(null)

  const load = useCallback(async (force = false) => {
    setLoading(true)
    try {
      const r = await fetch(`${API_URL}/market/scan${force ? '?force=true' : ''}`)
      const d = await r.json()
      setAssets(d.assets ?? [])
      setAt(d.generated_at ?? null)
      setError(!(d.assets?.length))
    } catch {
      setError(true)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
    const t = setInterval(() => load(), 60_000)
    return () => clearInterval(t)
  }, [load])

  const rows = useMemo(() => {
    const list = assets
      .filter(a => family === 'all' || a.family === family)
      .filter(a => dir === 'all' || a.direction === dir)
    const key: Record<SortKey, (a: ScanAsset) => number> = {
      score: a => Math.abs(a.score),
      change: a => Math.abs(a.change_1h),
      vol: a => a.atr_pct ?? 0,
    }
    return [...list].sort((a, b) => key[sort](b) - key[sort](a))
  }, [assets, family, dir, sort])

  const top = useMemo(() => [...assets].filter(a => a.direction !== 'NEUTRAL').sort((a, b) => Math.abs(b.score) - Math.abs(a.score)).slice(0, 3), [assets])

  const open = async (symbol: string) => {
    setOpening(symbol)
    try { await changeSymbol(symbol) } finally { setOpening(null); setView('terminal') }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold" style={{ color: 'var(--text-primary)' }}>Scanner</h1>
          <p className="text-sm mt-1" style={{ color: 'var(--text-muted)' }}>
            Tous les actifs, classés par force de tendance (bougies M5)
            {at && <> · mis à jour à {new Date(at * 1000).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}</>}
          </p>
        </div>
        <button className="btn py-1.5 text-xs" onClick={() => load(true)} disabled={loading}>
          {loading ? 'Analyse…' : '↻ Actualiser'}
        </button>
      </div>

      {/* Meilleures opportunités */}
      {top.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {top.map((a, i) => (
            <button key={a.symbol} onClick={() => open(a.symbol)}
              className="surface-solid p-4 text-left transition-transform hover:-translate-y-0.5">
              <div className="flex items-center justify-between mb-3">
                <span className="section-label">#{i + 1} opportunité</span>
                <DirBadge d={a.direction} />
              </div>
              <div className="flex items-end justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-bold" style={{ color: 'var(--text-primary)' }}>{a.label}</p>
                  <p className="font-mono text-sm" style={{ color: 'var(--text-secondary)' }}>{formatPrice(a.price)}</p>
                  <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>1h <Pct v={a.change_1h} /> · RSI {a.rsi ?? '—'}</p>
                </div>
                <Sparkline data={a.spark} up={a.change_window >= 0} width={110} height={44} />
              </div>
              <div className="mt-3"><ScoreBar score={a.score} /></div>
            </button>
          ))}
        </div>
      )}

      {/* Filtres — une seule ligne au-dessus du tableau */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="seg" role="group" aria-label="Famille">
          {FAMILIES.map(f => <button key={f.key} aria-pressed={family === f.key} onClick={() => setFamily(f.key)}>{f.label}</button>)}
        </div>
        <div className="seg" role="group" aria-label="Direction">
          <button aria-pressed={dir === 'all'} onClick={() => setDir('all')}>Toutes</button>
          <button aria-pressed={dir === 'BUY'} onClick={() => setDir('BUY')}>Achat</button>
          <button aria-pressed={dir === 'SELL'} onClick={() => setDir('SELL')}>Vente</button>
        </div>
        <div className="flex-1" />
        <span className="text-xs" style={{ color: 'var(--text-muted)' }}>Trier par</span>
        <div className="seg" role="group" aria-label="Tri">
          <button aria-pressed={sort === 'score'} onClick={() => setSort('score')}>Score</button>
          <button aria-pressed={sort === 'change'} onClick={() => setSort('change')}>Variation 1h</button>
          <button aria-pressed={sort === 'vol'} onClick={() => setSort('vol')}>Volatilité</button>
        </div>
      </div>

      <div className="surface-solid overflow-hidden">
        {error && !assets.length ? (
          <p className="text-sm text-center py-12" style={{ color: 'var(--text-muted)' }}>Scanner indisponible pour le moment. Réessayez dans quelques secondes.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead>
                <tr className="text-[10px] uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
                  <th className="px-4 py-3 font-semibold">Actif</th>
                  <th className="px-2 py-3 font-semibold">Prix</th>
                  <th className="px-2 py-3 font-semibold hidden md:table-cell">Tendance M5</th>
                  <th className="px-2 py-3 font-semibold">1h</th>
                  <th className="px-2 py-3 font-semibold hidden sm:table-cell">RSI</th>
                  <th className="px-2 py-3 font-semibold hidden lg:table-cell">ATR</th>
                  <th className="px-2 py-3 font-semibold">Score</th>
                  <th className="px-2 py-3 font-semibold hidden sm:table-cell">Signal</th>
                  <th className="px-4 py-3" />
                </tr>
              </thead>
              <tbody>
                {loading && !assets.length && Array.from({ length: 8 }).map((_, i) => (
                  <tr key={i} style={{ borderTop: '1px solid var(--border-subtle)' }}>
                    <td colSpan={9} className="px-4 py-3"><div className="h-6 rounded-lg animate-pulse" style={{ background: 'var(--bg-stat)' }} /></td>
                  </tr>
                ))}
                {rows.map(a => {
                  const isCurrent = a.symbol === current
                  return (
                    <tr key={a.symbol} className="transition-colors"
                      style={{ borderTop: '1px solid var(--border-subtle)', background: isCurrent ? 'color-mix(in srgb, var(--accent) 6%, transparent)' : undefined }}>
                      <td className="px-4 py-2.5">
                        <p className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>{a.label}</p>
                        <p className="text-[10px] font-mono" style={{ color: 'var(--text-muted)' }}>{a.symbol}{isCurrent && ' · suivi'}</p>
                      </td>
                      <td className="px-2 py-2.5 font-mono text-xs tabular-nums" style={{ color: 'var(--text-primary)' }}>{formatPrice(a.price)}</td>
                      <td className="px-2 py-2.5 hidden md:table-cell"><Sparkline data={a.spark} up={a.change_window >= 0} /></td>
                      <td className="px-2 py-2.5"><Pct v={a.change_1h} /></td>
                      <td className="px-2 py-2.5 hidden sm:table-cell font-mono text-xs" style={{ color: 'var(--text-secondary)' }}>{a.rsi ?? '—'}</td>
                      <td className="px-2 py-2.5 hidden lg:table-cell font-mono text-xs" style={{ color: 'var(--text-secondary)' }}>{a.atr_pct != null ? `${a.atr_pct.toFixed(2)}%` : '—'}</td>
                      <td className="px-2 py-2.5"><ScoreBar score={a.score} /></td>
                      <td className="px-2 py-2.5 hidden sm:table-cell"><DirBadge d={a.direction} /></td>
                      <td className="px-4 py-2.5 text-right">
                        <button className="btn py-1 px-2.5 text-xs" onClick={() => open(a.symbol)} disabled={opening === a.symbol}>
                          {opening === a.symbol ? '…' : 'Analyser →'}
                        </button>
                      </td>
                    </tr>
                  )
                })}
                {!loading && !rows.length && assets.length > 0 && (
                  <tr><td colSpan={9} className="text-sm text-center py-10" style={{ color: 'var(--text-muted)' }}>Aucun actif ne correspond à ces filtres.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <p className="text-xs" style={{ color: 'var(--text-faint)' }}>
        Score = tendance EMA20/50 (normalisée par l'ATR) + momentum + RSI. Indicatif — confirmez dans le Terminal avant d'entrer.
      </p>
    </div>
  )
}
