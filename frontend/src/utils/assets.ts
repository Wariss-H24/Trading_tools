/**
 * Catalogue des actifs affichés + changement d'actif côté backend.
 */
import { useMarketStore } from '../store/marketStore'
import { apiFetch } from './api'

export interface AssetItem { symbol: string; label: string }

export const VOLATILITY: AssetItem[] = [
  { symbol: 'R_10',    label: 'V10'     },
  { symbol: 'R_25',    label: 'V25'     },
  { symbol: 'R_50',    label: 'V50'     },
  { symbol: 'R_75',    label: 'V75'     },
  { symbol: 'R_100',   label: 'V100'    },
  { symbol: '1HZ10V',  label: 'V10 1s'  },
  { symbol: '1HZ25V',  label: 'V25 1s'  },
  { symbol: '1HZ50V',  label: 'V50 1s'  },
  { symbol: '1HZ75V',  label: 'V75 1s'  },
  { symbol: '1HZ100V', label: 'V100 1s' },
]

export const BOOM: AssetItem[] = [
  { symbol: 'BOOM300N', label: 'Boom 300'  },
  { symbol: 'BOOM500',  label: 'Boom 500'  },
  { symbol: 'BOOM1000', label: 'Boom 1000' },
]

export const CRASH: AssetItem[] = [
  { symbol: 'CRASH300N', label: 'Crash 300'  },
  { symbol: 'CRASH500',  label: 'Crash 500'  },
  { symbol: 'CRASH1000', label: 'Crash 1000' },
]

export const STEP: AssetItem[] = [
  { symbol: 'stpRNG', label: 'Step Index' },
]

export const ASSET_GROUPS: { label: string; items: AssetItem[] }[] = [
  { label: 'Volatility', items: VOLATILITY },
  { label: 'Boom',       items: BOOM },
  { label: 'Crash',      items: CRASH },
  { label: 'Step',       items: STEP },
]

const ALL = [...VOLATILITY, ...BOOM, ...CRASH, ...STEP]

export function assetLabel(symbol: string): string {
  return ALL.find(a => a.symbol === symbol)?.label ?? symbol
}

/**
 * Demande au backend de surveiller un autre actif puis vide l'état local.
 * Renvoie false si le serveur refuse : sans ça l'interface afficherait le nouvel
 * actif avec les prix de l'ancien. Serveur injoignable : le choix est gardé et
 * renvoyé à la reconnexion.
 */
export async function changeSymbol(symbol: string): Promise<boolean> {
  if (symbol === useMarketStore.getState().currentSymbol) return true
  try {
    const res = await apiFetch(`/settings/symbol?symbol=${encodeURIComponent(symbol)}`, { method: 'POST' })
    if (!res.ok) return false
  } catch { /* injoignable : voir ci-dessus */ }
  useMarketStore.getState().setCurrentSymbol(symbol)
  return true
}
