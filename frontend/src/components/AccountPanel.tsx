/**
 * Compte Deriv (Options / Deriv Trader) : solde, positions ouvertes, derniers contrats.
 * Données : store/accountStore (rafraîchi toutes les 15 s par useAccountPolling).
 */
import { useMemo, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useAccountStore, type AccountTransaction } from '../store/accountStore'
import { assetLabel } from '../utils/assets'
import { IconRefresh, IconShieldAlert } from './Icon'

const fmt = (n: number, d = 2) => n.toLocaleString('fr-FR', { minimumFractionDigits: d, maximumFractionDigits: d })
const signed = (n: number) => `${n >= 0 ? '+' : '−'}${fmt(Math.abs(n))}`
const time = (epoch: number) =>
  new Date(epoch * 1000).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })

const CONTRACT_LABEL: Record<string, string> = {
  CALL: 'Hausse', PUT: 'Baisse', CALLE: 'Hausse (égal)', PUTE: 'Baisse (égal)',
  MULTUP: 'Multiplier ↑', MULTDOWN: 'Multiplier ↓',
  DIGITOVER: 'Chiffre au-dessus', DIGITUNDER: 'Chiffre en dessous',
  DIGITEVEN: 'Chiffre pair', DIGITODD: 'Chiffre impair',
  DIGITMATCH: 'Chiffre égal', DIGITDIFF: 'Chiffre différent',
  ACCU: 'Accumulateur', ONETOUCH: 'Touche', NOTOUCH: 'Ne touche pas',
}
const contractLabel = (t: string) => CONTRACT_LABEL[t] ?? t
const isUp = (t: string) => /^(CALL|MULTUP|ONETOUCH)/.test(t)

/** Regroupe achat + vente d'un même contrat. */
interface ClosedContract {
  id: string
  symbol: string
  type: string
  stake: number
  result: number      // gain net (vente − mise)
  closed: boolean
  time: number
  description: string
}

function groupContracts(txs: AccountTransaction[]): ClosedContract[] {
  const byId = new Map<string, ClosedContract>()
  for (const t of txs) {
    if (!t.contract_id || (t.action !== 'buy' && t.action !== 'sell')) continue
    const c = byId.get(t.contract_id) ?? {
      id: t.contract_id, symbol: t.symbol, type: t.contract_type, stake: 0, result: 0,
      closed: false, time: t.timestamp, description: t.longcode,
    }
    if (t.action === 'buy') c.stake = -t.amount
    else { c.result = t.amount; c.closed = true }
    c.time = Math.max(c.time, t.timestamp)
    byId.set(t.contract_id, c)
  }
  // Une liste de N transactions peut couper un contrat : on ne garde que ceux dont on connaît la mise
  return [...byId.values()]
    .filter(c => c.stake > 0)
    .map(c => ({ ...c, result: c.closed ? c.result - c.stake : 0 }))
    .sort((a, b) => b.time - a.time)
}

function Stat({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <div className="stat-cell">
      <p className="stat-label">{label}</p>
      <p className="stat-value text-sm" style={color ? { color } : undefined}>{value}</p>
    </div>
  )
}

export function AccountPanel() {
  const { status, error, info, positions, transactions, fetchedAt, refresh } = useAccountStore(useShallow(s => ({
    status: s.status, error: s.error, info: s.info, positions: s.positions,
    transactions: s.transactions, fetchedAt: s.fetchedAt, refresh: s.refresh,
  })))
  const [tab, setTab] = useState<'positions' | 'history'>('positions')
  const [busy, setBusy] = useState(false)

  const contracts = useMemo(() => groupContracts(transactions), [transactions])
  const closed = contracts.filter(c => c.closed)
  const net = closed.reduce((s, c) => s + c.result, 0)
  const wins = closed.filter(c => c.result > 0).length

  const reload = async () => { setBusy(true); await refresh(); setBusy(false) }

  if (status === 'not_configured') {
    return (
      <div className="surface p-5">
        <p className="section-label mb-2">Compte Deriv</p>
        <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
          Pour voir ton solde et tes contrats Deriv Trader, ajoute dans <code>backend/.env</code> un token
          <code> DERIV_API_TOKEN=pat_…</code> et l'App ID de ton application (<code>DERIV_APP_ID</code>), créés sur developers.deriv.com,
          puis redémarre le serveur. Les comptes MT5 ne sont pas accessibles par l'API Deriv.
        </p>
      </div>
    )
  }

  if (!info) {
    return (
      <div className="surface p-5">
        <div className="flex items-center justify-between mb-3">
          <p className="section-label">Compte Deriv</p>
          <button onClick={reload} disabled={busy} className="text-xs font-semibold" style={{ color: 'var(--accent)' }}>Réessayer</button>
        </div>
        {status === 'error' ? (
          <p className="text-sm flex items-start gap-2" style={{ color: 'var(--color-down)' }}>
            <span className="shrink-0 mt-0.5"><IconShieldAlert size={16} /></span>{error}
          </p>
        ) : (
          <div className="h-16 rounded-xl animate-pulse" style={{ background: 'var(--bg-stat)' }} />
        )}
      </div>
    )
  }

  const pnlOpen = positions.reduce((s, p) => s + p.profit_loss, 0)

  return (
    <div className="surface p-5 space-y-4">
      {/* En-tête */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <p className="section-label">Compte Deriv · Options</p>
          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded"
            style={info.is_virtual ? { background: 'rgba(251,191,36,0.15)', color: 'var(--color-warn)' } : { background: 'rgba(78,222,163,0.15)', color: 'var(--accent)' }}>
            {info.is_virtual ? 'DÉMO' : 'RÉEL'}
          </span>
        </div>
        <div className="flex items-center gap-2">
          {fetchedAt && (
            <span className="text-[11px]" style={{ color: status === 'error' ? 'var(--color-down)' : 'var(--text-faint)' }}
              title={status === 'error' ? error ?? undefined : undefined}>
              {status === 'error' ? 'Mise à jour échouée · ' : ''}{new Date(fetchedAt).toLocaleTimeString('fr-FR')}
            </span>
          )}
          <button onClick={reload} disabled={busy} aria-label="Rafraîchir le compte" style={{ color: 'var(--text-muted)' }}>
            <IconRefresh size={16} className={busy ? 'animate-spin' : ''} />
          </button>
        </div>
      </div>

      {/* Solde + résumé */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <div className="stat-cell col-span-2 sm:col-span-1">
          <p className="stat-label">Solde</p>
          <p className="stat-value font-mono">{fmt(info.balance)} <span className="text-xs" style={{ color: 'var(--text-muted)' }}>{info.currency}</span></p>
        </div>
        <Stat label="Positions ouvertes" value={positions.length ? `${positions.length} · ${signed(pnlOpen)}` : '0'}
          color={positions.length ? (pnlOpen >= 0 ? 'var(--color-up)' : 'var(--color-down)') : undefined} />
        <Stat label={`Résultat ${closed.length} derniers`} value={closed.length ? `${signed(net)} ${info.currency}` : '—'}
          color={closed.length ? (net >= 0 ? 'var(--color-up)' : 'var(--color-down)') : undefined} />
        <Stat label="Contrats gagnés" value={closed.length ? `${wins} / ${closed.length}` : '—'} />
      </div>

      {/* Onglets */}
      <div className="seg w-full" role="tablist">
        <button role="tab" aria-pressed={tab === 'positions'} className="flex-1" onClick={() => setTab('positions')}>
          Ouvertes ({positions.length})
        </button>
        <button role="tab" aria-pressed={tab === 'history'} className="flex-1" onClick={() => setTab('history')}>
          Derniers contrats ({contracts.length})
        </button>
      </div>

      {tab === 'positions' && (
        positions.length === 0 ? (
          <p className="text-sm text-center py-4" style={{ color: 'var(--text-muted)' }}>Aucune position ouverte sur Deriv</p>
        ) : (
          <div className="space-y-2">
            {positions.map(p => {
              const up = p.profit_loss >= 0
              return (
                <div key={p.contract_id} className="rounded-lg px-3 py-2.5"
                  style={{ border: `1px solid ${up ? 'rgba(38,217,150,0.3)' : 'rgba(242,84,107,0.3)'}`, background: up ? 'rgba(38,217,150,0.06)' : 'rgba(242,84,107,0.06)' }}>
                  <div className="flex justify-between items-start gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                        {assetLabel(p.symbol)} <span className="text-xs font-normal" style={{ color: isUp(p.contract_type) ? 'var(--color-up)' : 'var(--color-down)' }}>{contractLabel(p.contract_type)}</span>
                      </p>
                      {p.duration && <p className="text-[11px] truncate" style={{ color: 'var(--text-muted)' }} title={p.duration}>{p.duration}</p>}
                    </div>
                    <p className="font-mono font-bold text-sm shrink-0" style={{ color: up ? 'var(--color-up)' : 'var(--color-down)' }}>
                      {signed(p.profit_loss)} <span className="text-[11px]">({p.profit_loss_pct >= 0 ? '+' : ''}{fmt(p.profit_loss_pct, 1)} %)</span>
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-x-3 text-[11px] mt-1" style={{ color: 'var(--text-muted)' }}>
                    <span>Mise <span className="font-mono" style={{ color: 'var(--text-secondary)' }}>{fmt(p.buy_price)}</span></span>
                    <span>Valeur <span className="font-mono" style={{ color: 'var(--text-secondary)' }}>{fmt(p.current_value)}</span></span>
                    {p.entry_spot > 0 && <span>Entrée <span className="font-mono">{p.entry_spot}</span></span>}
                    {p.current_spot > 0 && <span>Actuel <span className="font-mono">{p.current_spot}</span></span>}
                  </div>
                </div>
              )
            })}
          </div>
        )
      )}

      {tab === 'history' && (
        contracts.length === 0 ? (
          <p className="text-sm text-center py-4" style={{ color: 'var(--text-muted)' }}>Aucun contrat récent</p>
        ) : (
          <div className="overflow-x-auto max-h-80 overflow-y-auto">
            <table className="w-full text-xs">
              <thead className="sticky top-0" style={{ background: 'var(--bg-surface, var(--bg-stat))' }}>
                <tr style={{ color: 'var(--text-muted)' }}>
                  <th className="text-left font-semibold py-1.5">Heure</th>
                  <th className="text-left font-semibold py-1.5">Actif</th>
                  <th className="text-left font-semibold py-1.5">Type</th>
                  <th className="text-right font-semibold py-1.5">Mise</th>
                  <th className="text-right font-semibold py-1.5">Résultat</th>
                </tr>
              </thead>
              <tbody>
                {contracts.map(c => (
                  <tr key={c.id} style={{ borderTop: '1px solid var(--border-subtle)' }} title={c.description}>
                    <td className="py-1.5 font-mono" style={{ color: 'var(--text-muted)' }}>{time(c.time)}</td>
                    <td className="py-1.5" style={{ color: 'var(--text-primary)' }}>{assetLabel(c.symbol)}</td>
                    <td className="py-1.5" style={{ color: isUp(c.type) ? 'var(--color-up)' : 'var(--color-down)' }}>{contractLabel(c.type)}</td>
                    <td className="py-1.5 text-right font-mono">{fmt(c.stake)}</td>
                    <td className="py-1.5 text-right font-mono font-semibold"
                      style={{ color: !c.closed ? 'var(--text-muted)' : c.result >= 0 ? 'var(--color-up)' : 'var(--color-down)' }}>
                      {c.closed ? signed(c.result) : 'en cours'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}
    </div>
  )
}
