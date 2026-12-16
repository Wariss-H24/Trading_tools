/**
 * Volumes MT5 (lots) des indices synthétiques Deriv.
 *
 * Chaque actif a un volume minimum, un pas de volume et un maximum : MT5 refuse
 * un ordre sous le minimum ou qui ne tombe pas sur le pas (ex. Step Index : 0.15 refusé).
 *
 * Valeurs par défaut : tableaux publics de 2026 (fxnx.com, vindiforex.co.za), pas un
 * document officiel Deriv. Quand les sources se contredisent, le minimum le plus élevé
 * est retenu (un ordre au-dessus du minimum passe toujours). Elles sont modifiables
 * dans Paramètres → Volumes MT5 : à vérifier dans MT5 (Market Watch → Spécification).
 *
 * Gain/perte = volume × taille de contrat × variation de prix.
 */

export interface LotSpec {
  min: number        // volume minimum
  step: number       // pas de volume
  max: number        // volume maximum par ordre
  contract: number   // taille de contrat ($ par point pour 1 lot)
}

export const DEFAULT_LOT_SPECS: Record<string, LotSpec> = {
  R_10:      { min: 0.5,   step: 0.01,  max: 100, contract: 1 },
  R_25:      { min: 0.5,   step: 0.01,  max: 100, contract: 1 },
  R_50:      { min: 4,     step: 0.01,  max: 200, contract: 1 },
  R_75:      { min: 0.01,  step: 0.001, max: 20,  contract: 1 },
  R_100:     { min: 1,     step: 0.01,  max: 100, contract: 1 },
  '1HZ10V':  { min: 0.5,   step: 0.01,  max: 50,  contract: 1 },
  '1HZ25V':  { min: 0.005, step: 0.001, max: 20,  contract: 1 },
  '1HZ50V':  { min: 0.005, step: 0.001, max: 20,  contract: 1 },
  '1HZ75V':  { min: 0.05,  step: 0.001, max: 20,  contract: 1 },
  '1HZ100V': { min: 1,     step: 0.01,  max: 50,  contract: 1 },
  BOOM300N:  { min: 1,     step: 0.01,  max: 50,  contract: 1 },
  BOOM500:   { min: 0.2,   step: 0.01,  max: 50,  contract: 1 },
  BOOM1000:  { min: 0.2,   step: 0.01,  max: 50,  contract: 1 },
  CRASH300N: { min: 0.5,   step: 0.01,  max: 50,  contract: 1 },
  CRASH500:  { min: 0.2,   step: 0.01,  max: 50,  contract: 1 },
  CRASH1000: { min: 0.2,   step: 0.01,  max: 50,  contract: 1 },
  stpRNG:    { min: 0.1,   step: 0.1,   max: 200, contract: 10 },
}

const FALLBACK: LotSpec = { min: 0.01, step: 0.01, max: 100, contract: 1 }

/** Spécification effective : défaut de l'actif + réglages de l'utilisateur. */
export function lotSpecFor(symbol: string, overrides?: Record<string, Partial<LotSpec>>): LotSpec {
  const base = DEFAULT_LOT_SPECS[symbol] ?? FALLBACK
  const o = overrides?.[symbol] ?? {}
  const pick = (k: keyof LotSpec) => {
    const v = Number(o[k])
    return Number.isFinite(v) && v > 0 ? v : base[k]
  }
  return { min: pick('min'), step: pick('step'), max: pick('max'), contract: pick('contract') }
}

/** Nombre de décimales d'un pas (0.001 → 3). */
export function stepDecimals(step: number): number {
  const s = String(step)
  if (s.includes('e-')) return Number(s.split('e-')[1])
  return s.includes('.') ? s.split('.')[1].length : 0
}

export function formatLot(lot: number, spec: LotSpec): string {
  return lot.toFixed(Math.max(stepDecimals(spec.step), stepDecimals(spec.min)))
}

// Arrondi en nombre entier de pas, tolérant aux erreurs de flottants
const EPS = 1e-9
function floorToStep(v: number, step: number): number {
  return Math.floor(v / step + EPS) * step
}

/** Le volume tombe-t-il sur la grille min + k × pas ? */
function onStep(lot: number, spec: LotSpec): boolean {
  const k = (lot - spec.min) / spec.step
  return Math.abs(k - Math.round(k)) < 1e-6
}

export interface LotSizing {
  lots: number            // volume à saisir dans MT5 (conforme min / pas / max)
  ideal: number           // volume exact pour risquer le montant voulu
  risk: number            // risque réel en $ au stop avec `lots`
  belowMin: boolean       // le risque voulu impose un volume < minimum → risque réel plus élevé
  cappedMax: boolean      // plafonné au maximum par ordre
}

/**
 * Volume pour risquer `riskUsd` avec un stop à `slDistance` (en prix) :
 * volume = risque ÷ (distance × taille de contrat), arrondi vers le bas au pas,
 * jamais sous le minimum ni au-dessus du maximum.
 */
export function sizeLots(riskUsd: number, slDistance: number, spec: LotSpec): LotSizing | null {
  if (!(slDistance > 0) || !(riskUsd > 0)) return null
  const ideal = riskUsd / (slDistance * spec.contract)
  let lots = spec.min + floorToStep(Math.max(0, ideal - spec.min), spec.step)
  let belowMin = false, cappedMax = false
  if (ideal < spec.min) { lots = spec.min; belowMin = true }
  if (lots > spec.max) { lots = floorToStep(spec.max - spec.min, spec.step) + spec.min; cappedMax = true }
  lots = Number(lots.toFixed(Math.max(stepDecimals(spec.step), stepDecimals(spec.min))))
  return { lots, ideal, risk: lots * slDistance * spec.contract, belowMin, cappedMax }
}

/** Message d'erreur si MT5 refuserait ce volume, sinon null. */
export function lotError(lot: number, spec: LotSpec): string | null {
  if (!Number.isFinite(lot) || lot <= 0) return 'Volume invalide'
  if (lot < spec.min - EPS) return `Volume minimum : ${formatLot(spec.min, spec)} lot`
  if (lot > spec.max + EPS) return `Volume maximum : ${formatLot(spec.max, spec)} lots`
  if (!onStep(lot, spec)) {
    const below = spec.min + floorToStep(lot - spec.min, spec.step)
    return `Le volume doit avancer par pas de ${spec.step} (ex. ${formatLot(below, spec)} ou ${formatLot(below + spec.step, spec)})`
  }
  return null
}
