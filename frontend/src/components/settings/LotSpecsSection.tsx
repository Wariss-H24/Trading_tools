/**
 * Paramètres → Volumes MT5 : volume minimum, pas, maximum et taille de contrat par actif.
 * Les valeurs par défaut viennent de tableaux publics : à vérifier dans MT5.
 */
import { useState, type ReactNode } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useSettings } from '../../store/settingsStore'
import { useMarketStore } from '../../store/marketStore'
import { ASSET_GROUPS } from '../../utils/assets'
import { DEFAULT_LOT_SPECS, lotSpecFor, type LotSpec } from '../../utils/lots'

const FIELDS: { key: keyof LotSpec; label: string }[] = [
  { key: 'min', label: 'Minimum' },
  { key: 'step', label: 'Pas' },
  { key: 'max', label: 'Maximum' },
  { key: 'contract', label: 'Contrat' },
]

function Cell({ value, isDefault, onCommit, label }: {
  value: number; isDefault: boolean; onCommit: (v: number) => void; label: string
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const commit = () => {
    if (draft === null) return
    const v = Number(draft.replace(',', '.'))
    if (Number.isFinite(v) && v > 0) onCommit(v)
    setDraft(null)
  }
  return (
    <input
      inputMode="decimal" aria-label={label}
      value={draft ?? String(value)}
      onChange={e => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
      className="input-base w-full font-mono text-xs py-1.5 px-2"
      style={isDefault ? undefined : { borderColor: 'var(--accent)', color: 'var(--accent)' }}
    />
  )
}

export function LotSpecsSection({ Section }: {
  Section: (p: { id: string; title: string; desc?: string; children: ReactNode }) => ReactNode
}) {
  const { lotSpecs, setLotSpec } = useSettings(useShallow(s => ({ lotSpecs: s.lotSpecs, setLotSpec: s.setLotSpec })))
  const current = useMarketStore(s => s.currentSymbol)
  const nModified = Object.keys(lotSpecs).length

  return (
    <Section id="volumes" title="Volumes MT5"
      desc="MT5 refuse un ordre sous le volume minimum ou qui ne tombe pas sur le pas. Ces règles servent au calcul et à la vérification des lots. Les valeurs par défaut viennent de tableaux publics : vérifiez-les dans MT5 (Market Watch → clic droit → Spécification) et corrigez-les ici si besoin.">
      <div className="overflow-x-auto -mx-1 px-1">
        <table className="w-full text-xs" style={{ minWidth: 520 }}>
          <thead>
            <tr style={{ color: 'var(--text-muted)' }}>
              <th className="text-left font-semibold py-2 pr-2">Actif</th>
              {FIELDS.map(f => <th key={f.key} className="text-left font-semibold py-2 px-1">{f.label}</th>)}
              <th className="w-8" />
            </tr>
          </thead>
          <tbody>
            {ASSET_GROUPS.flatMap(g => g.items).filter(a => DEFAULT_LOT_SPECS[a.symbol]).map(a => {
              const spec = lotSpecFor(a.symbol, lotSpecs)
              const def = DEFAULT_LOT_SPECS[a.symbol]
              const modified = Boolean(lotSpecs[a.symbol])
              return (
                <tr key={a.symbol} style={{ borderTop: '1px solid var(--border-subtle)' }}>
                  <td className="py-1.5 pr-2 font-medium" style={{ color: a.symbol === current ? 'var(--accent)' : 'var(--text-primary)' }}>
                    {a.label}
                  </td>
                  {FIELDS.map(f => (
                    <td key={f.key} className="py-1.5 px-1">
                      <Cell label={`${f.label} ${a.label}`} value={spec[f.key]}
                        isDefault={spec[f.key] === def[f.key]}
                        onCommit={v => setLotSpec(a.symbol, { [f.key]: v })} />
                    </td>
                  ))}
                  <td className="py-1.5 pl-1">
                    {modified && (
                      <button title="Revenir aux valeurs par défaut" aria-label={`Réinitialiser ${a.label}`}
                        onClick={() => setLotSpec(a.symbol, null)}
                        className="text-sm" style={{ color: 'var(--text-muted)' }}>↺</button>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="text-xs pt-3" style={{ color: 'var(--text-muted)' }}>
        Contrat = gain ou perte en $ pour 1 lot quand le prix bouge de 1 (10 pour le Step Index).
        {nModified > 0 && ` ${nModified} actif${nModified > 1 ? 's' : ''} modifié${nModified > 1 ? 's' : ''} (en vert).`}
      </p>
    </Section>
  )
}
