/**
 * Carte "Ordres en attente" — style maquette premium.
 */
import { useMarketStore, type PendingOrder } from '../store/marketStore'
import { useSettings } from '../store/settingsStore'
import { IconArrowDown, IconArrowUp, IconBell, IconCheck, IconClock, IconPin, IconShieldAlert } from './Icon'

function ConfidenceBar({ value, label }: { value: number; label: string }) {
  const minScore = useSettings(s => s.strategies.min_score)
  // Vert : au-dessus du score minimum · ambre : proche (−15) · gris : loin
  const color = value >= minScore ? '#4edea3' : value >= minScore - 15 ? '#fbbf24' : '#6b7280'
  // Texte : mêmes teintes, assombries en mode clair (lisibilité)
  const inkColor = value >= minScore ? 'var(--ink-up)' : value >= minScore - 15 ? 'var(--color-warn)' : '#6b7280'
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between">
        <p className="text-[10px] font-bold tracking-[0.12em] uppercase" style={{ color: 'var(--ink-label)' }}>
          {label}
        </p>
        <span className="font-mono font-bold text-sm" style={{ color: inkColor }}>{value}%</span>
      </div>
      <div className="rounded-full overflow-hidden" style={{ height: 5, background: 'var(--line-07)' }}>
        <div
          className="h-full rounded-full"
          style={{ width: `${value}%`, background: `linear-gradient(90deg, ${color}, ${color}66)`, transition: 'width 0.6s ease' }}
        />
      </div>
    </div>
  )
}

/** Écart signé par rapport au prix d'entrée, ex. « +12.40 pts » */
function fmtDelta(d: number) {
  const a = Math.abs(d)
  const txt = a >= 100 ? a.toFixed(0) : a >= 1 ? a.toFixed(2) : a.toFixed(4)
  return `${d >= 0 ? '+' : '−'}${txt} pts`
}

function OrderCard({ order }: { order: PendingOrder }) {
  const isBuy      = order.direction === 'BUY'
  const dirColor   = isBuy ? 'var(--ink-up)' : 'var(--ink-down)'
  const dirBg      = isBuy ? 'rgba(78,222,163,0.15)'  : 'rgba(239,68,68,0.15)'
  const dirBorder  = isBuy ? 'rgba(78,222,163,0.35)'  : 'rgba(239,68,68,0.35)'
  const cardBorder = order.proximity_alert ? 'rgba(251,191,36,0.35)' : 'var(--line-07)'
  const against    = order.conditions_against ?? []

  return (
    <div className="rounded-2xl p-5 space-y-4" style={{ background: 'var(--card-deep)', border: `1px solid ${cardBorder}` }}>

      {/* ── Row 1 : header ── */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 flex-wrap">
          <span style={{ color: dirColor }}><IconPin size={15} /></span>
          <span className="text-zinc-100 font-bold text-sm">{order.level_label}</span>
          <span
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-black"
            style={{ background: dirBg, color: dirColor, border: `1px solid ${dirBorder}` }}
          >
            {isBuy ? <IconArrowUp size={11} /> : <IconArrowDown size={11} />}
            {order.direction}
          </span>
        </div>
        {order.proximity_alert ? (
          <span
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold animate-pulse"
            style={{ background: 'rgba(251,191,36,0.12)', color: 'var(--color-warn)', border: '1px solid rgba(251,191,36,0.3)' }}
          >
            <IconBell size={12} />
            Proche
          </span>
        ) : (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px]" style={{ color: 'var(--ink-label)', border: '1px solid var(--line-06)' }}>
            <IconBell size={12} />
            En attente
          </span>
        )}
      </div>

      {/* ── Row 2 : prix + distance | barre confiance ── */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
        {/* Gauche */}
        <div>
          <p className="text-[10px] font-bold tracking-[0.12em] uppercase mb-1" style={{ color: 'var(--ink-label)' }}>Prix cible</p>
          <p className="font-mono font-black leading-none mb-3" style={{ fontSize: 'clamp(22px,5vw,32px)', color: dirColor }}>
            {order.target_price.toFixed(4)}
          </p>
          <p className="text-[10px] font-bold tracking-[0.12em] uppercase mb-0.5" style={{ color: 'var(--ink-label)' }}>Distance</p>
          <p className="font-mono text-sm text-zinc-300 flex items-center gap-1.5 flex-wrap">
            <span style={{ color: dirColor }}>
              {isBuy ? <IconArrowDown size={13} /> : <IconArrowUp size={13} />}
            </span>
            {order.distance_atr != null && (
              <span className="font-semibold" style={{ color: dirColor }}>{order.distance_atr.toFixed(1)} ATR</span>
            )}
            <span className={order.distance_atr != null ? 'text-zinc-400' : 'font-semibold'}
              style={order.distance_atr != null ? undefined : { color: dirColor }}>
              {order.distance_pct.toFixed(3)}%
            </span>
            <span className="text-zinc-600">({order.distance_abs.toFixed(4)})</span>
          </p>
        </div>
        {/* Droite : barre confiance */}
        <div className="pt-1">
          <ConfidenceBar
            value={order.estimated_confidence}
            label={order.proximity_alert ? 'CONFIANCE ESTIMÉE À CE NIVEAU' : 'CONFIANCE ESTIMÉE'}
          />
        </div>
      </div>

      {/* ── Plan de sortie si l'analyse confirme ── */}
      {order.take_profit != null && order.stop_loss != null && (
        <div className="rounded-xl px-4 py-3" style={{ background: 'var(--inset)', border: '1px solid var(--line-06)' }}>
          <p className="text-[10px] font-bold tracking-[0.12em] uppercase mb-2" style={{ color: 'var(--ink-label)' }}>
            Si l'analyse confirme l'entrée à ce niveau
          </p>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <p className="text-[10px] uppercase tracking-wider text-zinc-500">Take Profit</p>
              <p className="font-mono font-bold text-sm" style={{ color: 'var(--ink-up)' }}>{order.take_profit.toFixed(4)}</p>
              <p className="font-mono text-[11px] text-zinc-500">{fmtDelta(order.take_profit - order.target_price)}</p>
            </div>
            <div>
              <p className="text-[10px] uppercase tracking-wider text-zinc-500">Stop Loss</p>
              <p className="font-mono font-bold text-sm" style={{ color: 'var(--ink-down)' }}>{order.stop_loss.toFixed(4)}</p>
              <p className="font-mono text-[11px] text-zinc-500">{fmtDelta(order.stop_loss - order.target_price)}</p>
            </div>
            <div>
              <p className="text-[10px] uppercase tracking-wider text-zinc-500">Gain / risque</p>
              <p className="font-mono font-bold text-sm text-zinc-200">{order.risk_reward != null ? `1 : ${order.risk_reward.toFixed(2)}` : '—'}</p>
            </div>
          </div>
          {order.exit_warning && (
            <p className="mt-2 text-[11px] text-amber-400 flex items-start gap-1.5">
              <IconShieldAlert size={12} /> <span>{order.exit_warning}</span>
            </p>
          )}
          <p className="mt-2 text-[11px] text-zinc-500 leading-snug">
            À utiliser seulement si le signal {isBuy ? 'ACHAT' : 'VENTE'} est confirmé au-dessus de ton score minimum. Le TP et le SL définitifs sont donnés avec le signal.
          </p>
        </div>
      )}

      {/* ── Row 3 : conditions | rationale ── */}
      {(order.conditions_at_target.length > 0 || against.length > 0 || order.rationale) && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-3 border-t border-white/[0.05]">

          {/* Conditions pour / contre */}
          {(order.conditions_at_target.length > 0 || against.length > 0) && (
            <div className="space-y-3">
              {order.conditions_at_target.length > 0 && (
                <div>
                  <p className="text-[10px] font-bold tracking-[0.12em] uppercase mb-2" style={{ color: 'var(--ink-label)' }}>
                    Conditions à ce niveau :
                  </p>
                  <ul className="space-y-1.5">
                    {order.conditions_at_target.map((c, i) => (
                      <li key={i} className="flex items-start gap-2">
                        <span className="shrink-0 mt-0.5" style={{ color: dirColor }}><IconCheck size={13} /></span>
                        <span className="text-zinc-300 text-xs leading-snug">{c}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {against.length > 0 && (
                <div>
                  <p className="text-[10px] font-bold tracking-[0.12em] uppercase mb-2" style={{ color: 'var(--ink-label)' }}>
                    Points de vigilance :
                  </p>
                  <ul className="space-y-1.5">
                    {against.map((c, i) => (
                      <li key={i} className="flex items-start gap-2">
                        <span className="shrink-0 mt-0.5 text-amber-400"><IconShieldAlert size={13} /></span>
                        <span className="text-zinc-400 text-xs leading-snug">{c}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          {/* Rationale */}
          {order.rationale && (
            <div
              className="rounded-xl px-4 py-3 flex items-start gap-2"
              style={{ background: 'var(--inset)', border: '1px solid var(--line-05)' }}
            >
              <span className="text-zinc-600 shrink-0 mt-0.5">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
                </svg>
              </span>
              <p className="text-zinc-400 text-xs leading-relaxed italic">{order.rationale}</p>
            </div>
          )}

        </div>
      )}
    </div>
  )
}

export function PendingOrdersCard() {
  const analysis = useMarketStore(s => s.analysis)
  const orders = analysis?.pending_orders ?? []
  const signal = analysis?.signal
  const minScore = useSettings(s => s.strategies.min_score)

  const shouldShow = !signal || signal.type === 'NEUTRAL' || signal.type === 'WAIT' || signal.confidence < minScore
  if (!shouldShow) return null

  const hasProximity = orders.some(o => o.proximity_alert)
  // Seuil « Proche » envoyé par le backend (en ATR M15, ou 0,3 % sans ATR)
  const ref = orders[0]
  const proximityLabel = ref?.proximity_atr != null
    ? `${ref.proximity_atr.toLocaleString('fr-FR')} ATR`
    : '0,3 %'
  const proximityPoints = ref?.proximity_atr != null && ref.proximity_distance
    ? `${ref.proximity_distance.toFixed(ref.proximity_distance >= 100 ? 0 : ref.proximity_distance >= 1 ? 2 : 4)} points`
    : null

  if (orders.length === 0) {
    return (
      <div className="surface-solid px-5 py-4 flex items-center gap-3 text-zinc-500">
        <IconClock size={15} />
        <p className="text-sm">
          {analysis && signal?.label?.startsWith('Volatilité extrême')
            ? 'Volatilité extrême — aucun prix cible proposé tant que le marché ne se calme pas.'
            : analysis
            ? <>Aucun prix cible n'atteint ton score minimum (<span className="text-amber-400 font-bold">{minScore}%</span>) pour l'instant — mieux vaut patienter.</>
            : 'Calcul des niveaux optimaux en cours...'}
        </p>
      </div>
    )
  }

  return (
    <div className="surface-solid overflow-hidden">

      {/* ── Header ── */}
      <div className="px-5 pt-5 pb-4 border-b border-white/[0.06] flex flex-col sm:flex-row sm:items-start justify-between gap-3">
        <div>
          <h3 className="text-white font-bold text-base sm:text-lg leading-tight">
            Attendre — Prix cibles recommandés
          </h3>
          <p className="text-zinc-500 text-xs mt-1 flex items-center gap-1.5 flex-wrap">
            <span style={{ color: 'var(--ink-up)' }}>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/>
              </svg>
            </span>
            Signal actuel &lt;&nbsp;
            <span className="text-amber-400 font-bold">{minScore}%</span>
            &nbsp;— entrez seulement à ces niveaux de précision.
          </p>
        </div>
        {hasProximity && (
          <span
            className="self-start sm:shrink-0 inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold animate-pulse"
            style={{ background: 'rgba(251,191,36,0.1)', color: 'var(--color-warn)', border: '1px solid rgba(251,191,36,0.3)' }}
          >
            <IconBell size={13} />
            Niveau proche détecté
          </span>
        )}
      </div>

      {/* ── Cards ── */}
      <div className="p-5 space-y-4">
        {orders.map((order, i) => (
          <OrderCard key={i} order={order} />
        ))}
      </div>

      {/* ── Footer ── */}
      <div className="px-5 py-3 border-t border-white/[0.06] text-center">
        <p className="text-zinc-500 text-[12px]">
          Ces niveaux sont calculés à partir des supports, résistances, Fibonacci et Bollinger Bands.
          La confiance estimée compte les arguments pour et retire les arguments contre.
          L'alerte « Proche » s'active quand le prix est à moins de{' '}
          <span className="text-emerald-400 font-bold">{proximityLabel}</span>{' '}
          du niveau cible{proximityPoints ? <> (≈ {proximityPoints} sur cet actif)</> : null}
          {' '}— réglable dans Paramètres → Notifications.
        </p>
      </div>

    </div>
  )
}
