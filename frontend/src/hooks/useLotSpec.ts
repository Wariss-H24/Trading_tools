import { useMemo } from 'react'
import { useSettings } from '../store/settingsStore'
import { lotSpecFor, type LotSpec } from '../utils/lots'

/** Volumes MT5 effectifs d'un actif (défaut + réglages de l'utilisateur). */
export function useLotSpec(symbol: string): LotSpec {
  const override = useSettings(s => s.lotSpecs[symbol])
  return useMemo(() => lotSpecFor(symbol, override ? { [symbol]: override } : undefined), [symbol, override])
}
