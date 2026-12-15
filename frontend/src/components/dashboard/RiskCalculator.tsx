/**
 * Calculateur de taille de position.
 * Risque ($) = capital × risque %. Taille = risque ÷ distance au Stop Loss.
 * Entrée / SL / TP pré-remplis depuis le plan du moteur, modifiables à la main.
 */
import { useEffect, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useMarketStore } from '../../store/marketStore'
import { useSettings } from '../../store/settingsStore'
import { formatPrice } from '../../utils/format'

function NumField({ label, value, onChange, suffix }: { label: string; value: string; onChange: (v: string) => void; suffix?: string }) {
  return (
    <label className="block min-w-0">
      <span className="stat-label block">{label}</span>
      <div className="relative">
        <input inputMode="decimal" value={value} onChange={e => onChange(e.target.value.replace(',', '.'))}
          className="input-base w-full font-mono text-sm pr-8" />
        {suffix && <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs" style={{ color: 'var(--text-muted)' }}>{suffix}</span>}
      </div>
    </label>
  )
}

export function RiskCalculator() {
  const { baseAmount, position, price, setView } = useMarketStore(useShallow(s => ({
    baseAmount: s.baseAmount, position: s.analysis?.position ?? null,
    price: s.currentTick?.price ?? null, setView: s.setCurrentView,
  })))
  const { riskPct, setRisk } = useSettings(useShallow(s => ({ riskPct: s.risk.riskPerTradePct, setRisk: s.setRisk })))

  const [entry, setEntry] = useState('')
  const [sl, setSl] = useState('')
  const [tp, setTp] = useState('')
  const [touched, setTouched] = useState(false)

  // Pré-remplissage depuis le plan du moteur tant que l'utilisateur n'a rien modifié
  useEffect(() => {
    if (touched) return
    if (position) {
      setEntry(String(position.entry_price))
      setSl(String(position.stop_loss))
      setTp(String(position.take_profit))
    } else if (price != null && !entry) {
      setEntry(String(price))
    }
  }, [position, price, touched, entry])

  const e = Number(entry), s = Number(sl), t = Number(tp)
  const riskUsd = (baseAmount * riskPct) / 100
  const dist = e && s ? Math.abs(e - s) : 0
  const size = dist > 0 ? riskUsd / dist : 0
  const rr = dist > 0 && t ? Math.abs(t - e) / dist : 0
  const gain = rr * riskUsd
  const valid = dist > 0

  const edit = (f: (v: string) => void) => (v: string) => { setTouched(true); f(v) }

  return (
    <div className="surface-solid p-5 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="section-label">Calculateur de position</p>
          <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>
            Capital {baseAmount} $ ·{' '}
            <button className="underline underline-offset-2" style={{ color: 'var(--accent)' }} onClick={() => setView('settings')}>modifier</button>
          </p>
        </div>
        {touched && (
          <button className="text-xs font-semibold" style={{ color: 'var(--text-muted)' }} onClick={() => setTouched(false)}>
            ↺ Plan du moteur
          </button>
        )}
      </div>

      <div>
        <div className="flex items-center justify-between mb-1.5">
          <span className="stat-label">Risque par trade</span>
          <span className="font-mono text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>{riskPct}% · {riskUsd.toFixed(2)} $</span>
        </div>
        <input type="range" min={0.25} max={5} step={0.25} value={riskPct} aria-label="Risque par trade"
          onChange={ev => setRisk({ riskPerTradePct: Number(ev.target.value) })} className="w-full accent-emerald-400" />
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div className="col-span-2"><NumField label="Entrée" value={entry} onChange={edit(setEntry)} /></div>
        <NumField label="Stop Loss" value={sl} onChange={edit(setSl)} />
        <NumField label="Take Profit" value={tp} onChange={edit(setTp)} />
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div className="stat-cell">
          <p className="stat-label">Taille de position</p>
          <p className="stat-value" style={{ color: valid ? 'var(--accent)' : undefined }}>{valid ? size.toFixed(size >= 1 ? 2 : 4) : '—'}</p>
          <p className="text-[10px] mt-1" style={{ color: 'var(--text-faint)' }}>unités (risque ÷ distance SL)</p>
        </div>
        <div className="stat-cell">
          <p className="stat-label">Distance SL</p>
          <p className="stat-value">{valid ? formatPrice(dist) : '—'}</p>
          <p className="text-[10px] mt-1" style={{ color: 'var(--text-faint)' }}>{valid && e ? `${((dist / e) * 100).toFixed(3)} % du prix` : 'renseignez entrée et SL'}</p>
        </div>
        <div className="stat-cell">
          <p className="stat-label">Ratio R:R</p>
          <p className="stat-value" style={{ color: rr >= 1.5 ? 'var(--color-up)' : rr > 0 ? 'var(--color-down)' : undefined }}>{rr ? `1 : ${rr.toFixed(2)}` : '—'}</p>
        </div>
        <div className="stat-cell">
          <p className="stat-label">Gain / perte max</p>
          <p className="stat-value text-sm">
            <span style={{ color: 'var(--color-up)' }}>{rr ? `+${gain.toFixed(2)}` : '—'}</span>
            <span style={{ color: 'var(--text-faint)' }}> / </span>
            <span style={{ color: 'var(--color-down)' }}>-{riskUsd.toFixed(2)}</span>
          </p>
        </div>
      </div>
      <p className="text-[10px] leading-relaxed" style={{ color: 'var(--text-faint)' }}>
        Estimation indicative. Vérifiez la taille de contrat et la mise minimale de votre plateforme.
      </p>
    </div>
  )
}
