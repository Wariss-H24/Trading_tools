/**
 * Solde du compte Deriv dans l'en-tête. Clic → page Positions (détail du compte).
 * Rien n'est affiché si aucun token n'est configuré dans backend/.env.
 */
import { useShallow } from 'zustand/react/shallow'
import { useAccountStore } from '../store/accountStore'
import { useMarketStore } from '../store/marketStore'

const fmt = (n: number) => n.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export function AccountWidget() {
  const { status, info, error, nOpen } = useAccountStore(useShallow(s => ({
    status: s.status, info: s.info, error: s.error, nOpen: s.positions.length,
  })))
  const setView = useMarketStore(s => s.setCurrentView)

  if (status === 'not_configured' || status === 'idle') return null

  if (!info) {
    if (status === 'loading') {
      return <div className="h-8 w-28 rounded-lg animate-pulse" style={{ background: 'var(--bg-stat)' }} aria-hidden />
    }
    return (
      <button onClick={() => setView('positions')} title={error ?? undefined}
        className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold"
        style={{ background: 'var(--bg-stat)', border: '1px solid var(--border-base)', color: 'var(--color-down)' }}>
        <span className="w-1.5 h-1.5 rounded-full" style={{ background: 'var(--color-down)' }} />
        Compte Deriv indisponible
      </button>
    )
  }

  return (
    <button onClick={() => setView('positions')}
      title={`Compte ${info.is_virtual ? 'démo' : 'réel'} ${info.loginid}${status === 'error' && error ? ` — dernière mise à jour échouée : ${error}` : ''}`}
      className="inline-flex items-center gap-1.5 sm:gap-2 px-2 sm:px-2.5 py-1 rounded-lg transition-colors"
      style={{ background: 'var(--bg-stat)', border: '1px solid var(--border-base)' }}
      aria-label={`Solde ${fmt(info.balance)} ${info.currency}, voir le compte`}>
      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded"
        style={info.is_virtual
          ? { background: 'rgba(251,191,36,0.15)', color: 'var(--color-warn)' }
          : { background: 'rgba(78,222,163,0.15)', color: 'var(--accent)' }}>
        {info.is_virtual ? 'DÉMO' : 'RÉEL'}
      </span>
      <span className="text-left leading-tight">
        <span className="block text-[13px] font-mono font-semibold" style={{ color: 'var(--text-primary)' }}>
          {fmt(info.balance)} <span className="hidden sm:inline text-[11px]" style={{ color: 'var(--text-muted)' }}>{info.currency}</span>
        </span>
        {nOpen > 0 && (
          <span className="hidden sm:block text-[10px]" style={{ color: 'var(--text-muted)' }}>
            {nOpen} position{nOpen > 1 ? 's' : ''} ouverte{nOpen > 1 ? 's' : ''}
          </span>
        )}
      </span>
      {status === 'error' && <span className="w-1.5 h-1.5 rounded-full" style={{ background: 'var(--color-down)' }} aria-hidden />}
    </button>
  )
}
