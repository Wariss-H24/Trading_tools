/**
 * Bandeau affiché quand le serveur refuse une route protégée (clé d'accès absente ou fausse).
 */
import { useAccess } from '../utils/api'

export function AccessBanner({ onOpenSettings }: { onOpenSettings: () => void }) {
  const denied = useAccess(s => s.denied)
  if (!denied) return null
  return (
    <div role="alert" className="mb-4 flex flex-wrap items-center gap-3 rounded-xl px-4 py-3 text-sm"
      style={{ background: 'var(--bg-stat)', border: '1px solid var(--color-down)', color: 'var(--text-primary)' }}>
      <span className="flex-1 min-w-0">{denied}</span>
      <button className="btn py-1.5 text-xs" onClick={onOpenSettings}>Ouvrir les paramètres</button>
    </div>
  )
}
