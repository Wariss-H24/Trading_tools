# wariss.md — Comment fonctionne l'application au complet

---

## Vue d'ensemble

L'application est un **copilote de trading** connecté à Deriv en temps réel.
Elle reçoit les prix, les analyse sur 5 timeframes, fait voter 6 stratégies, et dit au trader : **ACHETEZ / VENDEZ / NE RIEN FAIRE** — avec une explication claire et un plan de position (TP, SL, mise).

Elle est composée de deux parties qui communiquent via WebSocket :

```
Deriv API (WebSocket)
       ↓
  BACKEND Python (FastAPI)
  — reçoit les prix
  — calcule les indicateurs
  — prend la décision
       ↓ WebSocket
  FRONTEND React (Vite)
  — affiche tout en temps réel
```

---

## 1. Le Backend — Python / FastAPI

### Démarrage (`run.py` → `main.py`)

Quand tu lances `python run.py`, FastAPI démarre et exécute `startup_event()` qui lance deux tâches en parallèle :

1. `run_deriv_connection()` — connexion à Deriv et réception des données
2. `_connect_account()` — connexion au compte Deriv si un token est fourni dans `.env`

---

### Connexion à Deriv (`deriv_client.py`)

Le client se connecte à `wss://api.derivws.com/trading/v1/options/ws/public` (app_id 1089) via WebSocket.
L'ancienne adresse `wss://ws.binaryws.com/websockets/v3` ne répond plus (erreur HTTP 520).

Comme l'`app_id=1089` (démo publique) ne supporte pas les souscriptions en temps réel, le client **simule** un flux temps réel en faisant du **polling** : il demande les 2 derniers ticks toutes les 0.5 secondes.

Au démarrage, il récupère aussi :
- 30 ticks historiques (pour démarrer l'analyse immédiatement)
- 200 bougies OHLC pour chacun des 5 timeframes : 1min, 5min, 15min, 30min, 1h

Les messages reçus de Deriv sont surtout de 2 types :
- `history` → ticks récents (polling)
- `candles` → historique OHLC initial

Les bougies en cours sont ensuite construites localement à partir des ticks
(`candle_store.update_from_tick`).

---

### Stockage des données

**`tick_store.py`** — Buffer circulaire des 500 derniers ticks.
Chaque tick contient : `symbol`, `price`, `timestamp`, `pip_size`.

**`candle_store.py`** — Buffer de bougies OHLC par timeframe (1min, 5min, 15min, 30min, 1h).
Chaque bougie contient : `timestamp`, `open`, `high`, `low`, `close`, `granularity`.
Si une bougie avec le même timestamp arrive, elle est **mise à jour** (bougie en cours).

---

### Réception d'un tick → Analyse → Broadcast (`main.py`)

À chaque tick reçu, `on_tick_received()` est appelé :

1. Vérifie que le tick appartient bien à l'actif courant (ignore les ticks d'un ancien actif après un changement)
2. Ignore tout tick qui n'est pas strictement plus récent que le dernier
3. Ajoute le tick dans `tick_store` et met à jour les bougies en cours
4. Met à jour les trades ouverts du journal (TP / SL atteints ?)
5. Lance `analyze()` **seulement** si une bougie vient de se fermer ou si 1 seconde s'est écoulée
   depuis la dernière analyse (l'analyse coûte ~15-20 ms de CPU)
6. Envoie **un seul message** `tick` aux navigateurs : prix + bougies en cours + analyse si recalculée

---

### Le Moteur d'Analyse (`analysis/engine.py`)

C'est le cœur de l'application. La fonction `analyze()` suit un flux en 6 étapes.

#### Pré-condition : Verrou de signal

Avant de recalculer, le moteur vérifie si un signal est encore **verrouillé** (valide).
- Si oui → il retourne le signal verrouillé + vérifie l'invalidation tick par tick
- Si non → il recalcule tout

Un signal ne peut être émis qu'après **30 ticks minimum** (phase de collecte de données).

---

#### ÉTAPE 1 — Contexte marché (`market_context.py`)

Calculé sur les bougies M15. Détermine :
- **Phase** : `trending_up` / `trending_down` / `ranging` / `breakout`
- **Structure** : HH+HL (haussier) / LH+LL (baissier) / mixte
- **Swing High / Swing Low** sur 50 bougies
- **Volatilité** : low / medium / high / extreme (basé sur ATR%)

Si la volatilité est `extreme` → signal bloqué immédiatement, pas d'entrée.

---

#### ÉTAPE 2 — Analyse par Timeframe (`indicators.py`)

Pour chaque timeframe (1min, 5min, 15min, 30min, 1h), le moteur calcule :

| Indicateur | Rôle |
|-----------|------|
| EMA 20/50/200 | Direction de tendance |
| RSI 14 | Momentum (surachat/survente) |
| MACD 12/26/9 | Accélération / croisements |
| ATR 14 | Volatilité réelle |
| Bollinger Bands 20/2σ | Niveaux statistiques |
| Support / Résistance | Niveaux structurels sur 30 bougies |
| ADX 14 | Force de la tendance |
| FVG | Fair Value Gaps (zones d'imbalance) |

Chaque timeframe vote : **+1 (haussier)** / **-1 (baissier)** / **0 (neutre)**.

Le vote est pondéré : 1h (poids 4) > 30min et 15min (3) > 5min (2) > 1min (1).
BUY ou SELL si au moins 3 timeframes sont alignés (signal faible si 2).

**Filtre ADX** : si ADX < 20 (marché en range), le poids des signaux EMA/MACD est réduit car ils sont peu fiables en range.

---

#### ÉTAPE 3 — Consensus des stratégies (`analysis/strategies/`)

Le scorer (`scorer.py`) lance 6 stratégies, chacune notée sur 100 :

| Stratégie | Seuil | En bref |
|-----------|-------|---------|
| Trend + Pullback | 80 | Tendance EMA50/200 + ADX, repli sur l'EMA20, bougie de rejet / engulfing / inside bar |
| Breakout + Retest | 85 | Cassure d'un niveau clé H4 ou H1, retest du niveau, bougie de rejet |
| Multi-TF H1/M15/M5 | 70 | Tendance H1, zone M15, déclencheur M5 (MACD, engulfing, RSI qui passe 50) |
| Cassure de volatilité | 80 | Sortie du canal Donchian 20 après compression, ATR en expansion |
| Smart Money (SMC) | 80 | Balayage de liquidité → BOS/CHoCH → retour dans le FVG ou l'order block |
| P2dro | 75 | Pin bar + ligne de tendance + divergence RSI — **désactivée par défaut** |

**Règle de consensus** (réglable dans Paramètres → Stratégies) :
- au moins **3 stratégies activées d'accord** (consensus minimum, 3 à 6) et majorité pondérée ;
- score = moyenne pondérée, +5 si 3 d'accord, +8 si 4 ou plus ;
- entrée seulement si le **score ≥ 80** (score minimum, 75 à 95) ;
- **mode strict** (par défaut) : sans ce consensus, le vote des timeframes ne suffit pas.

**Filtres anti-faux signaux** :
- Range trop étroit (< 1.5×ATR) → signal bloqué
- Bougie M15 > 2×ATR → mouvement épuisé → bloqué
- Trend+Pullback et Multi-TF en contradiction → pénalité -10pts

---

#### ÉTAPE 4 — Confirmation structurelle (`confirmation.py`)

3 bougies M15 consécutives doivent valider (profil `trend_following`) :
1. EMA20 > EMA50 (BUY) ou EMA20 < EMA50 (SELL)
2. RSI > 45 (BUY) ou RSI < 55 (SELL)
3. MACD histogram dans le bon sens
4. +DI > -DI (BUY) ou -DI > +DI (SELL)

Si la confirmation échoue → signal visible mais **non actionnable** (mise = 0$, pas de verrou).

**Étape 4b — Price Action M5** (`price_action_confirm.py`) :
Détecte les patterns de bougies (Engulfing, Pinbar, Marubozu) sur M5.
Si un pattern confirme → peut valider le signal même sans les 3 bougies indicateurs.

---

#### ÉTAPE 5 — FVG / Smart Money (`indicators.py → detect_fvg`)

Détecte les **Fair Value Gaps** sur les 60 dernières bougies M15.

Un FVG est une zone d'imbalance créée quand le marché se déplace si vite qu'il laisse un vide :
- FVG haussier : `low[i] > high[i-2]` → zone d'achat potentielle
- FVG baissier : `high[i] < low[i-2]` → zone de vente potentielle

Si le prix est proche d'un FVG fort → +8 pts de confiance.
Si le prix est dans la zone → message "Entrée optimale".

---

#### ÉTAPE 6 — Verrou de signal (`signal_lock.py`)

Si le signal est actionnable (BUY/SELL + confirmation + confiance ≥ 60%) :
- Le signal est **verrouillé** pour 15min (confiance ≥ 80%) ou 10min
- Pendant le verrou, les ticks ne font que mettre à jour le prix
- Le verrou est cassé si les conditions d'invalidation sont détectées

**Invalidation tick par tick** :
- BUY invalidé si : support cassé, EMA20 < EMA50, RSI < 32
- SELL invalidé si : résistance cassée, EMA20 > EMA50, RSI > 68

---

### Gestion du risque (`indicators.py → recommended_stake`)

La mise recommandée dépend de :
- L'alignement MTF (4 ou 5 TF → 3%, 3 → 2%, 2 → 1%, < 2 → 0$)
- La confiance (60%→100% = 50%→100% du plafond)
- Le régime de volatilité (instable → 0$)

Le plan de position (`position_manager.py`) calcule :
- Take Profit = ATR × facteur actif (1.5× à 2.5×)
- Stop Loss = ATR × 1.5
- Risk/Reward, durée, nombre de répétitions max

---

### Changement d'actif (`main.py → /settings/symbol`)

Quand l'utilisateur change d'actif :
1. `_current_symbol` est mis à jour
2. `tick_store` et `candle_store` sont vidés
3. Le verrou de signal est réinitialisé
4. La connexion Deriv est fermée → reconnexion automatique avec le nouvel actif
5. Un message `symbol_changed` est broadcasté au frontend

---

### API REST et WebSocket (`routers/market.py`, `routers/account.py`)

Le backend expose (liste complète dans le README) :
- `WS /market/ws` — WebSocket principal (ticks + analyse + bougies)
- `GET /analysis` — dernière analyse complète
- `POST /settings/symbol` — changer l'actif
- `POST /settings/amount` — définir le capital
- `GET/POST /settings/strategies` — réglages du consensus des stratégies
- `GET /market/prices` et `GET /market/scan` — prix et scanner de tous les actifs
- `GET /journal/stats|trades|funnel` — journal de forward test
- `GET /account/info|positions|transactions` — compte Deriv (token requis)

### Journal de forward test (`journal.py`)

Chaque signal actionnable est enregistré (SQLite `data/journal.db`) et suivi jusqu'au TP, au SL
ou à 60 minutes, avec un **trade contrôle inverse** ouvert au même moment. C'est ce qui permet
de savoir si le moteur bat le hasard. Le **backtest** (`backend/backtest/`) fait la même mesure
sur l'historique.

---

## 2. Le Frontend — React / TypeScript / Vite

### Architecture

```
App.tsx (barre latérale + routage par #hash, vues chargées à la demande)
├── useWebSocket()      — connexion WS, réception messages
├── useStrategySync()   — envoie les réglages de stratégies au backend
├── useNotifications() / usePriceAlerts() — notifications, sons, alertes de prix
├── stores : marketStore, settingsStore, alertsStore, positionTracker
└── Vues :
    ├── HomeView       — page d'accueil
    ├── DashboardView  — décision, graphique, tableau MTF, calculateur de risque, alertes
    ├── TerminalView   — graphiques des 5 timeframes (Focus / Grille)
    ├── ScannerView    — tous les actifs (tendance, RSI, volatilité, score)
    ├── AnalysisView   — analyse détaillée (stratégies, FVG, confirmation…)
    ├── PositionsView  — plan de position + suivi manuel des positions
    ├── HistoryView    — journal : stats, signal vs contrôle, graphiques
    ├── SettingsView   — Paramètres (apparence, risque, stratégies, notifications…)
    └── SupportView    — Guide d'utilisation
```

---

### État global (`store/marketStore.ts`)

Zustand gère tout l'état de l'application :
- `currentTick` — dernier tick reçu
- `ticks[]` — 300 derniers ticks
- `analysis` — dernière analyse complète du backend
- `candles` — bougies OHLC par timeframe (1min/5min/15min/30min/1h)

**`store/settingsStore.ts`** — réglages persistés (`tt-settings`) : thème, graphiques, notifications,
son, risque et **stratégies** (activées, poids, consensus, score minimum, mode strict).
- `isReady` — true quand bougies + premier tick reçus (contrôle l'AppLoader)
- `currentSymbol` et `baseAmount` — persistés dans localStorage

---

### Connexion WebSocket (`hooks/useWebSocket.ts`)

Se connecte à `ws://localhost:8000/market/ws` (ou l'URL de prod).
Reconnexion automatique toutes les 3 secondes si déconnecté.

Gère 3 types de messages :
- `tick` → prix + bougies en cours + analyse (si recalculée)
- `candles_snapshot` → `store.setCandlesSnapshot()` — charge toutes les bougies
- `symbol_changed` → `store.setCurrentSymbol()` — réinitialise l'état

---

### Composants principaux

**`AppLoader`** — écran de chargement affiché tant que `isReady = false`.

**`DecisionBanner`** — la bannière principale : ACHETEZ / VENDEZ / NE RIEN FAIRE.
Affiche aussi le FVG optimal si disponible.

**`TradingChart`** (via `ChartPanel`) — graphique Lightweight Charts (TradingView).
Overlays : EMA20, EMA50, Bollinger Bands, FVG zones, Support/Résistance, niveaux de trade, RSI.
Sélecteur de timeframe : 1min / 5min / 15min / 30min / 1h.

**`SignalCard`** — signal + verrou 🔒 + compte à rebours + mise recommandée.

**`MarketHero`** — prix temps réel + variation + tendance.

**`AssetSelector`** — grille de sélection des actifs par famille.
Au clic → appel `POST /settings/symbol` + `store.setCurrentSymbol()`.

**`CapitalSettings`** — saisie du capital + aperçu des mises 1%/2%/3%.

**`MTFPanel` / `MtfTable`** — tableau des 5 timeframes avec direction, RSI, MACD, ATR.

**`FVGPanel`** — zones FVG avec force, distance, alertes de proximité.

**`StrategiesPanel`** — score des 6 stratégies, consensus x/N, score minimum, poids, « Ignorée » (dépliable).

**`ConfirmationCard`** — 3 bougies M15 + cercle de score + surveillance.

**`PositionCard`** — TP/SL/R:R/lots/durée/répétitions/sortie.

**`MarketContextCard`** — phase, structure, swing high/low, volatilité.

**`RiskCalculator`** — taille de position à partir du capital, du risque % et du stop.

**`PriceAlerts`** — alertes de prix (notification + son + toast).

**`PositionTracker`** — suivi manuel des positions ouvertes (style MT5).

**`AccountWidget`** — solde du compte Deriv (DÉMO / RÉEL) dans l'en-tête ; clic → page Positions.

**`AccountPanel`** — page Positions : solde, positions ouvertes avec P/L, derniers contrats (type, mise, résultat).
Données : `store/accountStore.ts`, rafraîchi toutes les 15 s par `useAccountPolling` (pause si l'onglet est caché).

---

### Flux complet d'un tick (de bout en bout)

```
1. Deriv renvoie les derniers ticks (polling toutes les 0.5s)
2. deriv_client.py reçoit → tick_store.add()
3. on_tick_received() → analyze() (au plus 1×/s ou à la clôture d'une bougie)
4. analyze() :
   a. Vérifie le verrou → si valide, retourne le signal verrouillé
   b. Sinon : Contexte → MTF → Stratégies → Confirmation → FVG → Verrou
5. Résultat broadcasté via WebSocket à tous les clients
6. Frontend reçoit le message "tick"
7. store.setTick() met à jour l'état global
8. Tous les composants React se re-rendent automatiquement
9. L'utilisateur voit le nouveau prix + signal en temps réel
```

---

## 3. Déploiement

Le projet peut être déployé sur :
- **Backend** : Render (render.yaml présent dans le projet)
- **Frontend** : Vercel (`frontend/vercel.json`)

Variables d'environnement nécessaires :
```
DERIV_APP_ID=1089 (ou l'App ID de votre application developers.deriv.com, requis pour le compte)
DERIV_API_TOKEN=  (optionnel — token « pat_… » pour voir le solde et les contrats)
```

---

## Résumé des fichiers clés

| Fichier | Rôle |
|---------|------|
| `backend/app/main.py` | Point d'entrée FastAPI, orchestration |
| `backend/app/deriv_client.py` | Connexion WebSocket Deriv |
| `backend/app/analysis/engine.py` | Moteur de décision (6 étapes) |
| `backend/app/analysis/indicators.py` | Tous les indicateurs techniques |
| `backend/app/analysis/market_context.py` | Phase et structure du marché |
| `backend/app/analysis/signal_lock.py` | Verrou de signal |
| `backend/app/analysis/confirmation.py` | Confirmation 3 bougies + invalidation |
| `backend/app/analysis/strategies/scorer.py` | Consensus pondéré des 6 stratégies |
| `backend/app/analysis/strategies/config.py` | Réglages du consensus (poids, seuils, mode strict) |
| `backend/app/journal.py` | Journal de forward test |
| `backend/backtest/run.py` | Backtest en ligne de commande |
| `backend/app/candle_store.py` | Buffer bougies OHLC |
| `backend/app/tick_store.py` | Buffer ticks |
| `frontend/src/App.tsx` | Composant racine React |
| `frontend/src/store/marketStore.ts` | État global Zustand |
| `frontend/src/hooks/useWebSocket.ts` | Connexion WebSocket frontend |
| `frontend/src/views/DashboardView.tsx` | Vue principale |
| `frontend/src/store/settingsStore.ts` | Paramètres persistés (dont stratégies) |
| `frontend/src/hooks/useStrategySync.ts` | Synchronisation des stratégies avec le backend |
