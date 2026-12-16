/**
 * Compte Deriv (Options / Deriv Trader) : solde, positions ouvertes, historique.
 * Une seule source pour l'en-tête et la page Positions. Rafraîchi par useAccountPolling.
 * Le serveur garde lui-même un cache de 10 s (une connexion Deriv pour les 3 routes).
 */
import { create } from 'zustand'
import { API_URL } from '../utils/api'

export interface AccountInfo {
  loginid: string
  balance: number
  currency: string
  account_type: string      // "demo" | "real"
  is_virtual: boolean
  status: string
  last_updated: number
}

export interface AccountPosition {
  contract_id: string
  contract_type: string
  symbol: string
  buy_price: number
  current_value: number
  profit_loss: number
  profit_loss_pct: number
  entry_spot: number
  current_spot: number
  date_start: number
  expiry_time: number | null
  status: string
  duration: string          // description longue du contrat
  payout: number
}

export interface AccountTransaction {
  transaction_id: string
  action: string            // buy | sell | deposit | withdrawal…
  amount: number
  balance_after: number
  contract_id: string | null
  symbol: string
  contract_type: string     // CALL, PUT, MULTUP…
  shortcode: string
  longcode: string
  timestamp: number
}

/** not_configured : pas de token dans backend/.env · error : token/App ID refusé ou réseau */
export type AccountStatus = 'idle' | 'loading' | 'ok' | 'not_configured' | 'error'

interface AccountState {
  status: AccountStatus
  error: string | null
  info: AccountInfo | null
  positions: AccountPosition[]
  transactions: AccountTransaction[]
  fetchedAt: number | null
  refresh: () => Promise<void>
}

async function detail(res: Response): Promise<string> {
  try {
    const body = await res.json()
    return typeof body?.detail === 'string' ? body.detail : `Erreur ${res.status}`
  } catch {
    return `Erreur ${res.status}`
  }
}

let inFlight: Promise<void> | null = null

export const useAccountStore = create<AccountState>()((set, get) => ({
  status: 'idle',
  error: null,
  info: null,
  positions: [],
  transactions: [],
  fetchedAt: null,

  refresh: () => {
    if (inFlight) return inFlight
    inFlight = (async () => {
      if (!get().info) set({ status: 'loading' })
      try {
        const infoRes = await fetch(`${API_URL}/account/info`)
        if (infoRes.status === 401) {
          set({ status: 'not_configured', error: await detail(infoRes), info: null })
          return
        }
        if (!infoRes.ok) {
          set({ status: 'error', error: await detail(infoRes) })
          return
        }
        const info = (await infoRes.json()) as AccountInfo
        // Même cache serveur : ces deux appels ne rouvrent pas de connexion Deriv
        const [posRes, txRes] = await Promise.all([
          fetch(`${API_URL}/account/positions`),
          fetch(`${API_URL}/account/transactions?limit=25`),
        ])
        const positions = posRes.ok ? ((await posRes.json()).positions ?? []) : get().positions
        const transactions = txRes.ok ? ((await txRes.json()).transactions ?? []) : get().transactions
        set({ status: 'ok', error: null, info, positions, transactions, fetchedAt: Date.now() })
      } catch {
        set({ status: 'error', error: 'Serveur inaccessible' })
      } finally {
        inFlight = null
      }
    })()
    return inFlight
  },
}))
