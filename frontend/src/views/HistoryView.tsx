/**
 * Page Historique — tous les trades enregistrés par le journal.
 * Stats globales · Signal vs Contrôle · Funnel de rejet · Tableau des trades
 */
import { useState } from 'react'
import { useJournal } from '../hooks/useJournal'
import type { JournalTrade, KindStats } from '../hooks/useJournal'
import { PerformanceCharts } from '../components/history/PerformanceCharts'
import {
  IconArrowDown, IconArrowUp, IconBarChart, IconChevronDown,
  IconChevronUp, IconInfo, IconRefresh, IconShieldAlert,
} from '../components/Icon'

// ── Icône historique ──────────────────────────────────────────────────────────
function IconHistory({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
      <path d="M3 3v5h5" />
      <path d="M12 7v5l4 2" />
    </svg>
  )
}

function IconTrendUp({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="22 7 13.5 15.5 8.5 10.5 2 17" />
      <polyline points="16 7 22 7 22 13" />
    </svg>
  )
}

// ── Helpers ───────────────────────────────────────────────────────────────────
function fmt(n: number, dec = 4) {
  return n.toFixed(dec)
}

function fmtDate(ts: number) {
  const d = new Date(ts * 1000)
  return d.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' }) +
    ' ' + d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
}

function rColor(r: number | null) {
  if (r === null) return 'var(--text-muted)'
  if (r > 0) return 'var(--accent)'
  if (r < 0) return 'var(--color-down)'
  return 'var(--text-muted)'
}

// ── Stat card ─────────────────────────────────────────────────────────────────
function StatCard({ label, value, sub, color = 'var(--text-primary)' }: {
  label: string; value: string; sub?: string; color?: string
}) {
  return (
    <div className="rounded-2xl p-4 flex flex-col gap-1"
      style={{ background: 'var(--bg-stat)', border: '1px solid var(--border-base)' }}>
      <p className="text-[11px] font-bold uppercase tracking-widest" style={{ color: 'var(--text-faint)' }}>{label}</p>
      <p className="text-2xl font-bold font-mono" style={{ color }}>{value}</p>
      {sub && <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>{sub}</p>}
    </div>
  )
}

// ── Signal vs Contrôle ────────────────────────────────────────────────────────
function SignalVsControl({ signal, control }: { signal: KindStats; control: KindStats }) {
  const hasEdge = signal.n >= 10 && signal.mean_r > control.mean_r + 0.05

  return (
    <div className="rounded-2xl overflow-hidden" style={{ border: '1px solid var(--border-base)' }}>
      <div className="px-5 py-4 flex items-center gap-3" style={{ borderBottom: '1px solid var(--border-base)', background: 'var(--bg-stat)' }}>
        <span style={{ color: '#a78bfa' }}><IconTrendUp size={15} /></span>
        <p className="text-[11px] font-bold uppercase tracking-widest" style={{ color: 'var(--text-faint)' }}>Signal vs Contrôle inverse</p>
        {hasEdge && (
          <span className="ml-auto text-[10px] font-bold px-2 py-0.5 rounded-full"
            style={{ background: 'rgba(78,222,163,0.15)', color: 'var(--accent)', border: '1px solid rgba(78,222,163,0.3)' }}>
            EDGE DÉTECTÉ
          </span>
        )}
      </div>
      <div className="grid grid-cols-2 divide-x divide-white/[0.06]">
        {[
          { label: 'Signal', s: signal, color: 'var(--accent)' },
          { label: 'Contrôle (inverse)', s: control, color: '#a78bfa' },
        ].map(({ label, s, color }) => (
          <div key={label} className="p-5 space-y-3">
            <p className="text-xs font-bold" style={{ color }}>{label}</p>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <p className="text-[10px]" style={{ color: 'var(--text-faint)' }}>Trades</p>
                <p className="font-mono font-bold text-sm" style={{ color: 'var(--text-primary)' }}>{s.n}</p>
              </div>
              <div>
                <p className="text-[10px]" style={{ color: 'var(--text-faint)' }}>Win rate</p>
                <p className="font-mono font-bold text-sm" style={{ color: 'var(--text-primary)' }}>{((s.win_rate ?? 0) * 100).toFixed(1)}%</p>
              </div>
              <div>
                <p className="text-[10px]" style={{ color: 'var(--text-faint)' }}>Espérance R</p>
                <p className="font-mono font-bold text-sm" style={{ color: s.mean_r > 0 ? 'var(--accent)' : s.mean_r < 0 ? 'var(--color-down)' : 'var(--text-muted)' }}>
                  {s.mean_r > 0 ? '+' : ''}{(s.mean_r ?? 0).toFixed(3)} R
                </p>
              </div>
              <div>
                <p className="text-[10px]" style={{ color: 'var(--text-faint)' }}>Total R</p>
                <p className="font-mono font-bold text-sm" style={{ color: s.total_r > 0 ? 'var(--accent)' : 'var(--color-down)' }}>
                  {s.total_r > 0 ? '+' : ''}{(s.total_r ?? 0).toFixed(2)} R
                </p>
              </div>
            </div>
            {/* Barre de win rate */}
            <div className="h-1.5 rounded-full overflow-hidden" style={{ background: 'var(--border-base)' }}>
              <div className="h-full rounded-full transition-all" style={{ width: `${Math.min((s.win_rate ?? 0) * 100, 100)}%`, background: color }} />
            </div>
          </div>
        ))}
      </div>
      {signal.n < 30 && (
        <div className="px-5 py-3 flex items-center gap-2" style={{ borderTop: '1px solid var(--border-base)', background: 'rgba(251,191,36,0.04)' }}>
          <IconInfo size={13} style={{ color: 'var(--color-warn)', flexShrink: 0 }} />
          <p className="text-[11px]" style={{ color: 'var(--color-warn)' }}>
            {signal.n} trades — résultats non significatifs. Besoin de 30+ pour conclure.
          </p>
        </div>
      )}
    </div>
  )
}

// ── Funnel de rejet ───────────────────────────────────────────────────────────
function FunnelPanel({ analyses, rejects }: { analyses: number; rejects: Record<string, number> }) {
  const [open, setOpen] = useState(false)
  const total = Object.values(rejects).reduce((a, b) => a + b, 0)
  const signalRate = analyses > 0 ? ((analyses - total) / analyses * 100).toFixed(1) : '0'

  return (
    <div className="rounded-2xl overflow-hidden" style={{ border: '1px solid var(--border-base)' }}>
      <button
        onClick={() => setOpen(o => !o)}
        className="w-full flex items-center gap-3 px-5 py-4"
        style={{ background: 'var(--bg-stat)', borderBottom: open ? '1px solid var(--border-base)' : 'none' }}
      >
        <span style={{ color: '#60a5fa' }}><IconShieldAlert size={15} /></span>
        <p className="text-[11px] font-bold uppercase tracking-widest flex-1 text-left" style={{ color: 'var(--text-faint)' }}>
          Funnel — pourquoi les signaux sont rejetés
        </p>
        <span className="text-[11px] font-mono mr-3" style={{ color: 'var(--text-muted)' }}>
          {analyses} analyses · {signalRate}% convertis
        </span>
        <span style={{ color: 'var(--text-muted)' }}>{open ? <IconChevronUp size={15} /> : <IconChevronDown size={15} />}</span>
      </button>

      {open && (
        <div className="p-5 space-y-2" style={{ background: 'var(--bg-card)' }}>
          {Object.entries(rejects).length === 0 ? (
            <p className="text-sm text-center py-4" style={{ color: 'var(--text-muted)' }}>
              Aucun rejet enregistré — le backend vient peut-être de démarrer.
            </p>
          ) : (
            Object.entries(rejects)
              .sort(([, a], [, b]) => b - a)
              .map(([reason, count]) => {
                const pct = total > 0 ? (count / total * 100) : 0
                return (
                  <div key={reason} className="space-y-1">
                    <div className="flex items-center justify-between">
                      <p className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>{reason}</p>
                      <p className="text-[11px] font-mono font-bold" style={{ color: 'var(--text-muted)' }}>
                        {count}× · {pct.toFixed(0)}%
                      </p>
                    </div>
                    <div className="h-1 rounded-full overflow-hidden" style={{ background: 'var(--border-base)' }}>
                      <div className="h-full rounded-full" style={{ width: `${pct}%`, background: 'rgba(96,165,250,0.5)' }} />
                    </div>
                  </div>
                )
              })
          )}
        </div>
      )}
    </div>
  )
}

// ── Ligne de trade ────────────────────────────────────────────────────────────
function TradeRow({ trade }: { trade: JournalTrade }) {
  const isBuy    = trade.direction === 'BUY'
  const isSignal = trade.kind === 'signal'
  const r        = trade.r_multiple

  const statusStyle: Record<string, { bg: string; text: string; border: string; label: string }> = {
    TP:      { bg: 'rgba(78,222,163,0.12)',  text: 'var(--accent)', border: 'rgba(78,222,163,0.3)',  label: 'TP ✓' },
    SL:      { bg: 'rgba(239,68,68,0.12)',   text: 'var(--color-down)', border: 'rgba(239,68,68,0.3)',   label: 'SL ✗' },
    EXPIRED: { bg: 'rgba(251,191,36,0.10)',  text: 'var(--color-warn)', border: 'rgba(251,191,36,0.25)', label: 'Expiré' },
    OPEN:    { bg: 'rgba(96,165,250,0.10)',  text: '#93c5fd', border: 'rgba(96,165,250,0.25)', label: 'Ouvert' },
  }
  const ss = statusStyle[trade.status] ?? statusStyle.OPEN

  return (
    <tr className="border-b transition-colors" style={{ borderColor: 'var(--border-subtle)' }}
      onMouseEnter={e => (e.currentTarget.style.background = 'rgba(255,255,255,0.02)')}
      onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}>

      {/* Date */}
      <td className="px-4 py-3 font-mono text-[11px]" style={{ color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
        {fmtDate(trade.opened_ts)}
      </td>

      {/* Actif */}
      <td className="px-4 py-3">
        <span className="font-mono text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>{trade.symbol}</span>
      </td>

      {/* Kind */}
      <td className="px-4 py-3">
        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full"
          style={isSignal
            ? { background: 'rgba(78,222,163,0.1)', color: 'var(--accent)', border: '1px solid rgba(78,222,163,0.25)' }
            : { background: 'rgba(167,139,250,0.1)', color: '#c4b5fd', border: '1px solid rgba(167,139,250,0.25)' }}>
          {isSignal ? 'Signal' : 'Contrôle'}
        </span>
      </td>

      {/* Direction */}
      <td className="px-4 py-3">
        <span className="flex items-center gap-1.5 text-xs font-bold"
          style={{ color: isBuy ? 'var(--accent)' : 'var(--color-down)' }}>
          {isBuy ? <IconArrowUp size={12} /> : <IconArrowDown size={12} />}
          {trade.direction}
        </span>
      </td>

      {/* Entrée */}
      <td className="px-4 py-3 font-mono text-xs" style={{ color: 'var(--text-secondary)' }}>
        {fmt(trade.entry, 4)}
      </td>

      {/* Sortie */}
      <td className="px-4 py-3 font-mono text-xs" style={{ color: 'var(--text-secondary)' }}>
        {trade.exit_price !== null ? fmt(trade.exit_price, 4) : '—'}
      </td>

      {/* Statut */}
      <td className="px-4 py-3">
        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full"
          style={{ background: ss.bg, color: ss.text, border: `1px solid ${ss.border}` }}>
          {ss.label}
        </span>
      </td>

      {/* R multiple */}
      <td className="px-4 py-3 font-mono text-sm font-bold" style={{ color: rColor(r) }}>
        {r !== null ? `${r > 0 ? '+' : ''}${r.toFixed(2)} R` : '—'}
      </td>

      {/* Confiance */}
      <td className="px-4 py-3 font-mono text-xs" style={{ color: 'var(--text-muted)' }}>
        {trade.confidence !== null ? `${trade.confidence}%` : '—'}
      </td>
    </tr>
  )
}

// ── Vue principale ────────────────────────────────────────────────────────────
export function HistoryView() {
  const { trades, stats, funnel, loading, error, filter, setFilter, symbol, setSymbol, refresh } = useJournal()

  const allStats  = stats?.by_asset?.['all']
  const sigStats  = allStats?.signal
  const ctrlStats = allStats?.control
  const outcomes  = allStats?.outcomes ?? {}

  const symbols = stats ? Object.keys(stats.by_asset).filter(k => k !== 'all') : []

  // Résumé outcomes
  const tpCount      = outcomes['TP']      ?? 0
  const slCount      = outcomes['SL']      ?? 0
  const expiredCount = outcomes['EXPIRED'] ?? 0
  const totalClosed  = (stats?.total_closed ?? 0)
  const winRate      = totalClosed > 0 ? (tpCount / totalClosed * 100).toFixed(1) : '—'
  const totalR       = sigStats ? sigStats.total_r : 0

  return (
    <div className="space-y-5 pb-10">

      {/* ── En-tête ── */}
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl flex items-center justify-center shrink-0"
            style={{ background: 'rgba(78,222,163,0.12)', border: '1px solid rgba(78,222,163,0.25)', color: 'var(--accent)' }}>
            <IconHistory size={18} />
          </div>
          <div>
            <h1 className="text-lg font-bold" style={{ color: 'var(--text-primary)' }}>Historique des trades</h1>
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
              Forward test · Signal vs Contrôle inverse
            </p>
          </div>
        </div>
        <button
          onClick={refresh}
          className="flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-semibold transition-all"
          style={{ background: 'var(--bg-stat)', border: '1px solid var(--border-base)', color: 'var(--text-secondary)', cursor: 'pointer' }}
          onMouseEnter={e => (e.currentTarget.style.borderColor = 'rgba(78,222,163,0.4)')}
          onMouseLeave={e => (e.currentTarget.style.borderColor = 'var(--border-base)')}
        >
          <IconRefresh size={13} /> Actualiser
        </button>
      </div>

      {/* ── Erreur / chargement ── */}
      {error && (
        <div className="rounded-2xl px-5 py-4 flex items-center gap-3"
          style={{ background: 'rgba(239,68,68,0.08)', border: '1px solid rgba(239,68,68,0.25)' }}>
          <IconShieldAlert size={15} style={{ color: 'var(--color-down)', flexShrink: 0 }} />
          <p className="text-sm" style={{ color: 'var(--color-down)' }}>{error} — le backend doit être démarré.</p>
        </div>
      )}

      {loading && !stats && (
        <div className="flex items-center justify-center py-16 gap-3" style={{ color: 'var(--text-muted)' }}>
          <span className="w-4 h-4 border-2 border-emerald-400/50 border-t-transparent rounded-full animate-spin" />
          <span className="text-sm">Chargement du journal...</span>
        </div>
      )}

      {(!loading || stats) && (
        <>
          {/* ── Stats globales ── */}
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-5 gap-3">
            <StatCard label="Trades clôturés" value={String(totalClosed)} sub="signal uniquement" />
            <StatCard
              label="Win rate"
              value={winRate === '—' ? '—' : `${winRate}%`}
              sub={`${tpCount} TP · ${slCount} SL`}
              color={parseFloat(winRate) > 50 ? 'var(--accent)' : parseFloat(winRate) < 40 ? 'var(--color-down)' : 'var(--text-primary)'}
            />
            <StatCard
              label="Total R"
              value={totalClosed > 0 ? `${totalR > 0 ? '+' : ''}${totalR.toFixed(2)} R` : '—'}
              sub="net après coûts"
              color={totalR > 0 ? 'var(--accent)' : totalR < 0 ? 'var(--color-down)' : 'var(--text-muted)'}
            />
            <StatCard label="Expirés" value={String(expiredCount)} sub="sans TP ni SL" color="var(--text-muted)" />
            <StatCard label="Ouverts" value={String(stats?.open_signals ?? 0)} sub="en cours" color="#93c5fd" />
          </div>

          {/* ── Avertissement ── */}
          {stats?.warning && (
            <div className="rounded-2xl px-5 py-3 flex items-center gap-3"
              style={{ background: 'rgba(251,191,36,0.06)', border: '1px solid rgba(251,191,36,0.2)' }}>
              <IconInfo size={14} style={{ color: 'var(--color-warn)', flexShrink: 0 }} />
              <p className="text-xs" style={{ color: 'var(--color-warn)' }}>{stats.warning}</p>
            </div>
          )}

          {/* ── Signal vs Contrôle ── */}
          {!error && sigStats && ctrlStats && (
            <SignalVsControl signal={sigStats} control={ctrlStats} />
          )}

          {/* ── Performance (équité + réussite par heure) ── */}
          <PerformanceCharts />

          {/* ── Funnel ── */}
          {!error && funnel && (
            <FunnelPanel analyses={funnel.analyses} rejects={funnel.rejects} />
          )}

          {/* ── Tableau des trades ── */}
          <div className="rounded-2xl overflow-hidden" style={{ border: '1px solid var(--border-base)' }}>

            {/* Header tableau */}
            <div className="px-5 py-4 flex flex-wrap items-center gap-3"
              style={{ background: 'var(--bg-stat)', borderBottom: '1px solid var(--border-base)' }}>
              <span style={{ color: 'var(--accent)' }}><IconBarChart size={15} /></span>
              <p className="text-[11px] font-bold uppercase tracking-widest" style={{ color: 'var(--text-faint)' }}>
                Trades ({trades.length})
              </p>

              <div className="ml-auto flex items-center gap-2 flex-wrap">
                {/* Filtre kind */}
                <div className="flex rounded-lg overflow-hidden" style={{ border: '1px solid var(--border-base)' }}>
                  {(['all', 'signal', 'control'] as const).map(k => (
                    <button key={k} onClick={() => setFilter(k)}
                      className="px-3 py-1.5 text-[11px] font-bold transition-colors"
                      style={filter === k
                        ? { background: 'rgba(78,222,163,0.15)', color: 'var(--accent)' }
                        : { background: 'transparent', color: 'var(--text-muted)', cursor: 'pointer' }}>
                      {k === 'all' ? 'Tous' : k === 'signal' ? 'Signal' : 'Contrôle'}
                    </button>
                  ))}
                </div>

                {/* Filtre actif */}
                {symbols.length > 0 && (
                  <select
                    value={symbol}
                    onChange={e => setSymbol(e.target.value)}
                    className="px-3 py-1.5 rounded-lg text-[11px] font-bold"
                    style={{
                      background: 'var(--bg-card)', border: '1px solid var(--border-base)',
                      color: 'var(--text-secondary)', cursor: 'pointer',
                    }}
                  >
                    <option value="all">Tous les actifs</option>
                    {symbols.map(s => <option key={s} value={s}>{s}</option>)}
                  </select>
                )}
              </div>
            </div>

            {/* Tableau */}
            {trades.length === 0 ? (
              <div className="px-5 py-16 text-center space-y-3">
                <p className="text-sm font-semibold" style={{ color: 'var(--text-secondary)' }}>
                  Aucun trade enregistré
                </p>
                <p className="text-xs max-w-sm mx-auto" style={{ color: 'var(--text-muted)' }}>
                  Le journal se remplit automatiquement quand le backend est actif et qu'un signal
                  BUY/SELL confirmé est émis (confiance ≥ 60%, 3 bougies M15 validées).
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[750px]">
                  <thead>
                    <tr style={{ borderBottom: '1px solid var(--border-base)', background: 'var(--bg-stat)' }}>
                      {['Date', 'Actif', 'Type', 'Dir.', 'Entrée', 'Sortie', 'Statut', 'R multiple', 'Confiance'].map(h => (
                        <th key={h} className="px-4 py-3 text-left text-[10px] font-bold uppercase tracking-widest"
                          style={{ color: 'var(--text-faint)' }}>
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {trades.map(t => <TradeRow key={t.id} trade={t} />)}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  )
}
