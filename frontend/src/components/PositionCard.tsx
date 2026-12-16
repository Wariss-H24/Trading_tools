/**
 * Carte de position — TP, SL, lots, durée, répétitions, sortie.
 */
import { useShallow } from 'zustand/react/shallow'
import { useMarketStore } from '../store/marketStore'
import { useSettings } from '../store/settingsStore'
import { useLotSpec } from '../hooks/useLotSpec'
import { formatLot, sizeLots } from '../utils/lots'
import { IconArrowDown, IconArrowUp, IconClock, IconInfo, IconRefresh } from './Icon'

function Row({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <div className="flex justify-between items-center py-1.5 border-b border-gray-700/50 last:border-0">
      <span className="text-gray-400 text-sm">{label}</span>
      <span className={`font-mono text-sm font-semibold ${color ?? 'text-white'}`}>{value}</span>
    </div>
  )
}

export function PositionCard() {
  const { analysis, symbol, baseAmount } = useMarketStore(useShallow(s => ({ analysis: s.analysis, symbol: s.currentSymbol, baseAmount: s.baseAmount })))
  const riskPct = useSettings(s => s.risk.riskPerTradePct)
  const minScore = useSettings(s => s.strategies.min_score)
  const spec = useLotSpec(symbol)
  const pos = analysis?.position
  const sig = analysis?.signal

  if (!pos) {
    return (
      <div className="surface p-5">
        <h3 className="text-zinc-200 font-semibold text-sm mb-2">Plan de position</h3>
        <p className="text-zinc-500 text-sm text-center py-6">
          {sig?.type === 'WAIT' || !sig
            ? 'En attente d\'un signal...'
            : 'Signal insuffisant — pas de position suggérée'}
        </p>
      </div>
    )
  }

  const isBuy = pos.direction === 'BUY'
  const riskUsd = (baseAmount * riskPct) / 100
  const sizing = sizeLots(riskUsd, Math.abs(pos.entry_price - pos.stop_loss), spec)
  const dirColor = isBuy ? 'text-green-400' : 'text-red-400'
  const dirBg = isBuy ? 'bg-green-500/10 border-green-500/30' : 'bg-red-500/10 border-red-500/30'

  return (
    <div className="surface p-5">
      <div className="flex items-center justify-between mb-4">
        <h3 className="text-zinc-200 font-semibold text-sm">Plan de position</h3>
        <span className={`text-sm font-bold px-3 py-1 rounded-lg border ${dirBg} ${dirColor} inline-flex items-center gap-1.5`}>
          {isBuy ? <IconArrowUp size={14} /> : <IconArrowDown size={14} />}
          <span>{pos.direction}</span>
        </span>
      </div>

      {/* Statut du signal */}
      {sig && (
        <div className="mb-4">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-xs font-semibold" style={{ color: 'var(--text-secondary)' }}>Statut du signal</span>
            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full border"
              style={sig.confidence >= minScore
                ? { background: 'rgba(78,222,163,0.15)', color: 'var(--accent)', borderColor: 'rgba(78,222,163,0.3)' }
                : { background: 'rgba(251,191,36,0.15)', color: 'var(--color-warn)', borderColor: 'rgba(251,191,36,0.3)' }}>
              {sig.confidence >= minScore ? 'AU-DESSUS DE TON SEUIL' : 'SOUS TON SEUIL'} · {Math.round(sig.confidence)} % / {minScore} %
            </span>
          </div>
          {sig.why && <p className="text-zinc-300 text-sm leading-relaxed">{sig.why}</p>}
        </div>
      )}

      {/* Prix d'entrée, TP, SL */}
      <div className="grid grid-cols-3 gap-2 mb-4">
        <div className="bg-gray-700/50 rounded-lg p-3 text-center">
          <p className="text-gray-500 text-xs mb-1">Entrée</p>
          <p className="text-white font-mono font-bold">{pos.entry_price.toFixed(4)}</p>
        </div>
        <div className="bg-green-500/10 border border-green-500/20 rounded-lg p-3 text-center">
          <p className="text-green-400 text-xs mb-1">Take Profit</p>
          <p className="text-green-400 font-mono font-bold">{pos.take_profit.toFixed(4)}</p>
          <p className="text-green-500/70 text-xs">+{pos.tp_pips.toFixed(1)} pips</p>
        </div>
        <div className="bg-red-500/10 border border-red-500/20 rounded-lg p-3 text-center">
          <p className="text-red-400 text-xs mb-1">Stop Loss</p>
          <p className="text-red-400 font-mono font-bold">{pos.stop_loss.toFixed(4)}</p>
          <p className="text-red-500/70 text-xs">-{pos.sl_pips.toFixed(1)} pips</p>
        </div>
      </div>

      {/* Volume MT5 conforme aux règles de l'actif */}
      {sizing && (
        <div className="rounded-lg px-3 py-2 mb-4 border"
          style={sizing.belowMin
            ? { borderColor: 'rgba(242,84,107,0.35)', background: 'rgba(242,84,107,0.08)' }
            : { borderColor: 'rgba(78,222,163,0.25)', background: 'rgba(78,222,163,0.08)' }}>
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold" style={{ color: 'var(--text-secondary)' }}>Volume MT5 conseillé</span>
            <span className="font-mono font-bold text-sm" style={{ color: sizing.belowMin ? 'var(--color-down)' : 'var(--accent)' }}>
              {formatLot(sizing.lots, spec)} lot
            </span>
          </div>
          <p className="text-[11px] mt-1" style={{ color: 'var(--text-muted)' }}>
            Risque {sizing.risk.toFixed(2)} $ au stop ({riskPct} % visé = {riskUsd.toFixed(2)} $) · min {formatLot(spec.min, spec)} · pas {spec.step}
          </p>
          {sizing.belowMin && (
            <p className="text-[11px] mt-1" style={{ color: 'var(--color-down)' }}>
              Même au volume minimum, ce trade risque {((sizing.risk / baseAmount) * 100).toFixed(1)} % du capital : à éviter.
            </p>
          )}
        </div>
      )}

      {/* Détails */}
      <div className="space-y-0 mb-4">
        <Row label="Risk/Reward" value={`1 : ${pos.risk_reward.toFixed(2)}`}
          color={pos.risk_reward >= 1.5 ? 'text-green-400' : 'text-yellow-400'} />
        <Row label="Mise options (Deriv Trader)" value={`${pos.total_stake.toFixed(2)}$`} />
        <Row label="Gain potentiel" value={`+${pos.potential_gain.toFixed(2)}$`} color="text-green-400" />
        <Row label="Perte max" value={`-${pos.potential_loss.toFixed(2)}$`} color="text-red-400" />
      </div>

      {/* Durée */}
      <div className="bg-blue-500/10 border border-blue-500/20 rounded-lg px-3 py-2 mb-3">
        <p className="text-blue-300 text-xs font-semibold inline-flex items-center gap-1.5">
          <IconClock size={14} />
          <span>Durée suggérée</span>
        </p>
        <p className="text-white text-sm mt-0.5">{pos.duration.label}</p>
      </div>

      {/* Répétitions */}
      <div className="bg-gray-700/40 rounded-lg px-3 py-2 mb-3">
        <p className="text-gray-400 text-xs font-semibold mb-0.5 inline-flex items-center gap-1.5">
          <IconRefresh size={14} />
          <span>Répétitions</span>
        </p>
        <p className="text-gray-300 text-xs">{pos.repeat.advice}</p>
      </div>

      {/* Message de sortie */}
      <div className="bg-gray-900/60 border border-gray-600 rounded-lg px-3 py-2 mb-3">
        <p className="text-gray-400 text-xs font-semibold mb-1 inline-flex items-center gap-1.5">
          <IconInfo size={14} />
          <span>Quand sortir ?</span>
        </p>
        <p className="text-gray-200 text-xs leading-relaxed">{pos.exit_message}</p>
      </div>

      {/* Avertissement */}
      {pos.warning && (
        <div className="bg-orange-500/10 border border-orange-500/30 rounded-lg px-3 py-2">
          <p className="text-orange-300 text-xs">{pos.warning}</p>
        </div>
      )}
    </div>
  )
}
