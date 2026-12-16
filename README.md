# Deriv AI Trading Assistant (Trading Tools)

Assistant d'aide à la décision connecté à Deriv : analyse multi-timeframe en temps réel, consensus de 6 stratégies techniques, Fair Value Gaps, gestion du risque, scanner multi-actifs, journal de forward test et backtester.

> **Avertissement** — Outil d'aide à la décision, pas une garantie de gain. Les indices synthétiques Deriv sont générés par un algorithme aléatoire : aucun test mené à ce jour (backtest et journal) n'a montré d'avantage statistique durable. Ne tradez jamais de l'argent que vous ne pouvez pas perdre.

---

## Table des matières

1. [Fonctionnalités](#fonctionnalités)
2. [Stack technique](#stack-technique)
3. [Démarrage rapide](#démarrage-rapide)
4. [Architecture du projet](#architecture-du-projet)
5. [Flux de décision](#flux-de-décision)
6. [Les stratégies et le consensus](#les-stratégies-et-le-consensus)
7. [Gestion du risque](#gestion-du-risque)
8. [Actifs supportés](#actifs-supportés)
9. [Interface (pages)](#interface-pages)
10. [API backend](#api-backend)
11. [Journal et backtest : mesurer l'avantage réel](#journal-et-backtest--mesurer-lavantage-réel)
12. [Variables d'environnement et déploiement](#variables-denvironnement-et-déploiement)
13. [Feuille de route](#feuille-de-route)

---

## Fonctionnalités

- **Données temps réel** Deriv (ticks + bougies OHLC sur 5 timeframes : 1min, 5min, 15min, 30min, 1h).
- **Moteur d'analyse en 6 étapes** : contexte de marché → vote multi-timeframe → consensus des stratégies → confirmation 3 bougies → FVG → verrou du signal.
- **6 stratégies** (dont P2dro, désactivée par défaut) combinées par un **consensus pondéré** réglable dans les Paramètres : au moins 3 stratégies d'accord et un score ≥ 80 par défaut.
- **Plan de position** : TP / SL basés sur l'ATR, risk/reward, mise recommandée, durée, répétitions.
- **Terminal multi-TF**, **Scanner** de tous les actifs, **alertes de prix**, notifications navigateur et sons.
- **Journal de forward test** (signal vs contrôle inverse) avec statistiques et courbe d'équité.
- **Backtester** hors ligne sur l'historique Deriv, avec test nul (entrées aléatoires).
- **Compte Deriv Options / Deriv Trader** (optionnel) : solde dans l'en-tête, positions ouvertes et derniers contrats dans la page Positions. Les comptes MT5 ne sont pas accessibles par l'API Deriv.
- **Volumes MT5 conformes** : minimum, pas et maximum de chaque actif (réglables), vérifiés au calcul et à la saisie des lots.
- Thème sombre / clair, application installable (PWA).

---

## Stack technique

| Couche | Technologies |
|--------|-------------|
| Frontend | React 19 · TypeScript · Vite · Tailwind CSS v4 · Zustand · Lightweight Charts v4 · PWA |
| Backend | Python 3.12 · FastAPI · Uvicorn · websockets · pydantic-settings · SQLite (journal) |
| Données | API WebSocket Deriv — `wss://api.derivws.com/trading/v1/options/ws/public` (app_id 1089) |

---

## Démarrage rapide

### Backend

```bash
cd backend

# Python 3.12 requis
py -3.12 -m venv venv
venv\Scripts\activate          # Windows
# source venv/bin/activate     # Linux / macOS

pip install -r requirements.txt

copy .env.example .env         # puis éditer .env (token Deriv optionnel)

python run.py
```

- API : `http://localhost:8000` — documentation interactive : `http://localhost:8000/docs`
- Sous Windows, si la console affiche des erreurs d'encodage : `set PYTHONIOENCODING=utf-8`.

### Frontend

```bash
cd frontend
npm install
copy .env.example .env.local   # VITE_WS_URL=ws://localhost:8000
npm run dev
```

Interface : `http://localhost:5173`

### Commandes utiles

| Commande | Dossier | Rôle |
|----------|---------|------|
| `npm run build` | frontend | Vérification TypeScript + build de production |
| `npm run lint` | frontend | Lint (oxlint) |
| `python stats.py` | backend | Statistiques du journal (signal vs contrôle) |
| `python -m backtest.run` | backend | Backtest (voir plus bas) |
| `python test_ws.py` | backend | Diagnostic de la connexion Deriv |

---

## Architecture du projet

```
deriv-ai-trading-assistant/
├── backend/
│   ├── run.py                       # Lance uvicorn (app.main:app)
│   ├── stats.py                     # Stats du journal en ligne de commande
│   ├── test_ws.py                   # Diagnostic WebSocket Deriv
│   ├── app/
│   │   ├── main.py                  # FastAPI, démarrage, cadence d'analyse, /settings/*
│   │   ├── config.py                # Variables d'environnement (.env)
│   │   ├── deriv_client.py          # Client Deriv (polling des ticks + bougies)
│   │   ├── tick_store.py            # 500 derniers ticks
│   │   ├── candle_store.py          # Bougies OHLC par TF (1min/5min/15min/30min/1h)
│   │   ├── assets.py                # Catalogue des actifs (Volatility/Boom/Crash/Step)
│   │   ├── account.py               # Compte Deriv : nouvelle API (comptes → OTP → WebSocket), cache 10 s
│   │   ├── journal.py               # Journal de forward test (SQLite)
│   │   ├── live_state.py            # État partagé (capital, dernière analyse)
│   │   ├── connection_manager.py    # Diffusion WebSocket vers les navigateurs
│   │   ├── routers/
│   │   │   ├── market.py            # WS /market/ws, bougies, ticks, prix, scanner
│   │   │   ├── account.py           # /account/*
│   │   │   └── journal.py           # /journal/* (stats, trades, funnel)
│   │   └── analysis/
│   │       ├── engine.py            # Moteur : flux en 6 étapes + gardes
│   │       ├── indicators.py        # EMA, RSI, MACD, ATR, ADX, Bollinger, S/R, FVG, mise
│   │       ├── market_context.py    # Phase, structure HH/HL, volatilité
│   │       ├── confirmation.py      # Confirmation 3 bougies + invalidation
│   │       ├── price_action_confirm.py # Confirmation Price Action M5
│   │       ├── signal_lock.py       # Verrou du signal (10–15 min)
│   │       ├── pending_order.py     # Prix cibles quand le signal est faible
│   │       ├── position_manager.py  # TP / SL / durée / répétitions
│   │       └── strategies/
│   │           ├── config.py        # Réglages du consensus (poids, seuils, mode strict)
│   │           ├── scorer.py        # Consensus pondéré + filtres anti-faux signaux
│   │           ├── _utils.py        # ATR, swings, rejets, engulfing, resample…
│   │           ├── trend_pullback.py
│   │           ├── breakout_retest.py
│   │           ├── multi_tf.py
│   │           ├── volatility_breakout.py
│   │           ├── smc.py
│   │           └── p2dro.py
│   ├── backtest/                    # run.py, engine.py, data_fetcher.py, report.py
│   └── data/                        # journal.db + cache du backtest (non versionnés)
│
└── frontend/
    └── src/
        ├── App.tsx                  # Coque : barre latérale, routage par #hash, vues chargées à la demande
        ├── views/                   # Accueil, Dashboard, Terminal, Scanner, Analyse,
        │                            # Positions, Historique, Paramètres, Guide
        ├── components/              # Bannière, graphique, panneaux d'analyse…
        ├── store/                   # marketStore, settingsStore, alertsStore, positionTracker
        ├── hooks/                   # useWebSocket, useStrategySync, useJournal, usePriceAlerts…
        └── utils/                   # api, format, indicateurs côté client, actifs
```

---

## Flux de décision

Le prix est diffusé à chaque tick. L'analyse complète tourne **au plus une fois par seconde** (et immédiatement à la clôture d'une bougie). Tant qu'un signal est verrouillé, seuls le prix et l'invalidation sont vérifiés.

```
Tick reçu
 ├─► Signal verrouillé encore valide ?
 │     OUI → mise à jour du prix + contrôle d'invalidation tick par tick
 │           (invalidé → signal NEUTRE, verrou cassé)
 └─► NON → analyse complète
       ÉTAPE 1  Contexte M15 : phase, structure HH/HL ou LH/LL, volatilité
                GARDE 1 : volatilité extrême → NE RIEN FAIRE
       ÉTAPE 2  5 timeframes : EMA, RSI, MACD, ATR, ADX, Bollinger, S/R
                Vote pondéré : 1h ×4 · 30min ×3 · 15min ×3 · 5min ×2 · 1min ×1
                BUY/SELL si ≥ 3 TF alignés (signal faible si 2)
                GARDE 2 : structure contraire au signal → bloqué
       ÉTAPE 3  Consensus des stratégies (voir section suivante)
                GARDE 3  : filtres anti-faux signaux → signal annulé
                GARDE 3b : mode strict, consensus ou score insuffisant → NEUTRE
       ÉTAPE 4  Confirmation : 3 bougies M15 consécutives (EMA20/50, RSI, MACD, +DI/−DI)
                4b : un pattern Price Action M5 (engulfing, pin bar, marubozu) peut confirmer
                GARDE 4 : non confirmé → signal affiché mais mise = 0
       ÉTAPE 5  FVG sur 60 bougies M15 : FVG fort proche → +8, proche → +4
       ÉTAPE 6  Verrou si BUY/SELL confirmé, confiance ≥ 60 et mise > 0
                Durée : 15 min (confiance ≥ 80) ou 10 min
```

**Invalidation pendant le verrou** : stop cassé, support/résistance rompu, croisement EMA20/EMA50 contraire, RSI extrême.

Un signal n'est jamais émis avant **30 ticks** reçus.

---

## Les stratégies et le consensus

Chaque stratégie note la situation sur 100 et n'est « active » qu'au-dessus de son seuil. Toutes tournent sur M15 (avec H4/H1/M5 selon le cas).

| Stratégie | Clé | Seuil | Logique |
|-----------|-----|-------|---------|
| Trend + Pullback | `trend_pullback` | 80 | Tendance EMA50/200 (repli EMA20/50) + ADX (< 20 bloque) · repli dans la zone EMA20 · déclencheur : rejet, engulfing ou cassure d'inside bar |
| Breakout + Retest | `breakout_retest` | 85 | Niveaux clés H4 (reconstruits depuis H1) et H1 · cassure ≥ 0,2 ATR dans les 12 dernières bougies · retest ±0,3 ATR · bougie de rejet |
| Multi-TF H1/M15/M5 | `multi_timeframe` | 70 | Tendance H1 · zone M15 · déclencheur M5 : croisement MACD, engulfing, RSI qui franchit 50 avec MACD du bon côté de 0 |
| Cassure de volatilité | `volatility_breakout` | 80 | Clôture hors du canal Donchian 20 · maintien ≤ 1,5 ATR du niveau · expansion de l'ATR · compression préalable des Bollinger |
| Smart Money (SMC) | `smc` | 80 | Balayage de liquidité → BOS/CHoCH → premier retour dans le FVG ou l'order block de l'impulsion |
| P2dro | `p2dro` | 75 | Pin bar H1/M30 + ligne de tendance + divergence RSI. **Désactivée par défaut** (comparaison possible) |

Les anciennes variantes ont été **fusionnées** pour éviter les doublons : EMA + ADX et zone EMA20/50 + pin/inside bar → Trend + Pullback ; Break & Retest H4 → Breakout + Retest ; RSI 50 + MACD → déclencheur Multi-TF. Pas de D1 : les indices tournent 24h/24 et H4 suffit.

### Règle du consensus (`scorer.py`)

1. Seules les stratégies **activées** comptent.
2. Direction retenue si **au moins N stratégies actives sont d'accord** (N = consensus minimum, plafonné au nombre de stratégies activées) **et** si elles ont la majorité **pondérée**.
3. Score = moyenne pondérée des stratégies d'accord, + 5 si 3 d'accord, + 8 si 4 ou plus. P2dro (si activée) : + 10 si elle confirme, − 5 si elle contredit.
4. **Filtres anti-faux signaux** : range < 1,5 ATR ou bougie M15 > 2 ATR → bloqué ; Trend + Pullback et Multi-TF opposées → − 10.
5. Entrée autorisée si non filtré, direction définie et **score ≥ score minimum**.

### Réglages (Paramètres → Stratégies, ou `POST /settings/strategies`)

| Réglage | Défaut | Bornes |
|---------|--------|--------|
| Consensus minimum | 3 | 3 → nombre de stratégies activées (max 6) |
| Score minimum | 80 | 75 → 95 |
| Mode strict | activé | sans consensus, le vote des timeframes seul ne donne pas de signal |
| Poids par stratégie | ×1 | ×0,5 → ×3 |
| Stratégies activées | toutes sauf P2dro | au moins 3 |

Les mêmes bornes sont appliquées côté serveur : une valeur hors limite est ramenée dans les bornes, et désactiver trop de stratégies renvoie une erreur 422.

---

## Gestion du risque

### Mise recommandée (`indicators.recommended_stake`)

| Timeframes alignés | Plafond |
|--------------------|---------|
| 4 ou 5 | 3 % du capital |
| 3 | 2 % |
| 2 | 1 % |
| < 2, marché instable ou signal neutre | 0 |

La confiance module le plafond : 60 % → 100 % de confiance = 50 % → 100 % du plafond. Aucune mise n'est proposée sans confirmation.

### Plan de position (`position_manager.py`)

| Paramètre | Calcul |
|-----------|--------|
| Take Profit | ATR × facteur de l'actif (1,5 à 2,5) |
| Stop Loss | ATR × 1,5 |
| Risk/Reward | TP / SL |
| Durée | adaptée à l'actif |
| Répétitions | budget de série limité, 5 au maximum |

Le **calculateur de risque** du Dashboard calcule la taille de position : risque ($) = capital × risque %, taille = risque ÷ distance au stop.

---

## Actifs supportés

| Famille | Symboles | Remarque |
|---------|----------|----------|
| Volatility | R_10, R_25, R_50, R_75, R_100 | Volatilité constante |
| Volatility (1s) | 1HZ10V, 1HZ25V, 1HZ50V, 1HZ75V, 1HZ100V | Un tick par seconde — **1HZ50V par défaut** |
| Boom | BOOM300N, BOOM500, BOOM1000 | Pics haussiers → **BUY uniquement** |
| Crash | CRASH300N, CRASH500, CRASH1000 | Pics baissiers → **SELL uniquement** |
| Step | stpRNG | Pas fixes, mouvements réguliers |

---

## Interface (pages)

| Page | Contenu |
|------|---------|
| Accueil | Présentation, prix de tous les actifs en direct |
| Dashboard | Bannière ACHETEZ / VENDEZ / NE RIEN FAIRE, prix, signal + verrou, graphique, tableau MTF, calculateur de risque, alertes de prix |
| Terminal | Graphiques des 5 timeframes : disposition « Focus » ou « Grille ». Raccourcis : 1–5 = TF, G = disposition, F = plein écran |
| Scanner | Tous les actifs sur M5 : tendance, RSI, volatilité, score (rafraîchi toutes les 60 s) |
| Analyse | Contexte, confirmation, stratégies et consensus, FVG, ordres en attente, MTF, flux de ticks |
| Positions | Choix de l'actif et du capital, **compte Deriv** (solde, positions ouvertes, derniers contrats), plan de position avec volume MT5 conseillé, ordres en attente, suivi manuel des positions (lots vérifiés) |
| Historique | Journal : statistiques, signal vs contrôle, entonnoir des rejets, graphiques de performance |
| Paramètres | Apparence, marché et risque, **volumes MT5** (min / pas / max / contrat par actif), **stratégies** (consensus, score, mode strict, poids), graphiques, notifications et son, export / import, état du système |
| Guide | Mode d'emploi et règles d'entrée |

Les réglages sont enregistrés dans le navigateur (`localStorage`, clé `tt-settings`). Les réglages de stratégies sont envoyés au backend à chaque modification et à chaque reconnexion.

---

## API backend

| Méthode | Endpoint | Description |
|---------|----------|-------------|
| GET | `/` · `/health` | Statut, compteurs, nombre de bougies |
| WS | `/market/ws` | Flux temps réel (ticks, analyse, bougies) |
| GET | `/market/last-tick` · `/market/ticks?limit=N` | Derniers ticks |
| GET | `/market/candles` · `/market/candles/{tf}` | Bougies (tous TF ou un TF) |
| GET | `/market/prices` | Dernier prix de tous les actifs (cache 3 s) |
| GET | `/market/scan?force=true` | Scanner multi-actifs (cache serveur) |
| GET | `/analysis` | Dernière analyse complète |
| GET / POST | `/settings/amount` | Capital de référence |
| GET / POST | `/settings/strategies` | Réglages du consensus des stratégies |
| POST | `/settings/symbol?symbol=X` | Changer l'actif suivi |
| GET | `/assets` | Catalogue des actifs |
| GET | `/account/status` · `/account/info` | Statut et solde du compte |
| GET | `/account/positions` · `/account/transactions?limit=N` | Positions et historique |
| POST | `/account/connect` · `/account/set-token` | Reconnexion / token saisi dans l'interface (gardé en mémoire uniquement) |
| GET | `/journal/stats` · `/journal/trades` · `/journal/funnel` | Journal de forward test |

### Messages WebSocket envoyés au navigateur

| `type` | Contenu |
|--------|---------|
| `tick` | prix + bougie en cours de chaque TF (`candles`) + `analysis` quand elle vient d'être recalculée (signal, stratégies, FVG, position…) |
| `candles_snapshot` | toutes les bougies de chaque TF (à la connexion et après un changement d'actif) |
| `symbol_changed` | l'actif a changé : le navigateur réinitialise son état |

Un seul message par tick : il n'y a plus de message `candle_update` séparé.

Exemple de réglage des stratégies :

```bash
curl -X POST http://localhost:8000/settings/strategies \
  -H "Content-Type: application/json" \
  -d '{"min_consensus": 3, "min_score": 80, "strict": true,
       "enabled": {"p2dro": false}, "weights": {"smc": 1.5}}'
```

---

## Journal et backtest : mesurer l'avantage réel

### Journal de forward test (`app/journal.py`)

Chaque signal actionnable est enregistré dans `backend/data/journal.db` avec son TP/SL, puis suivi tick par tick (60 min maximum). Pour chaque signal, un **trade contrôle inverse** est ouvert au même instant. Si le moteur a un vrai avantage, le signal doit nettement battre son contrôle. Page **Historique** ou `python stats.py`.

### Backtest (`backend/backtest/`)

```bash
cd backend
python -m backtest.run                                   # 1HZ50V, 90 jours
python -m backtest.run --symbol R_50 --days 60 --cost 0.02
python -m backtest.run --min-score 85 --min-consensus 4 --disable p2dro,smc
```

| Option | Rôle |
|--------|------|
| `--symbol` / `--days` | Actif et profondeur d'historique (Deriv limite l'historique M1 à environ 44 jours) |
| `--cost` | Commission en % |
| `--refresh` | Ignorer le cache `backend/data/cache/` |
| `--no-null` | Désactiver le test nul (entrées aléatoires) |
| `--min-score` / `--min-consensus` / `--disable` | Mêmes réglages que la page Paramètres |

Le backtest n'entre que lorsque le moteur valide (`enter_now`), comme en direct. Il est lent : comptez environ une heure pour 40 jours.

**Résultats actuels (1HZ50V, environ 44 jours)** : aucune stratégie seule ni aucun consensus ne bat nettement le hasard (R moyen entre −0,2 et +0,05, du même ordre que l'incertitude). Avec consensus 3 + score 80 + mode strict, le moteur **n'a émis aucun signal** sur environ 35 jours : plusieurs stratégies d'accord au même instant est un événement très rare. Prochaines pistes : tester Boom/Crash et Step Index, et un consensus sur une fenêtre glissante.

---

## Variables d'environnement et déploiement

### `backend/.env`

```env
DERIV_APP_ID=1089           # ou l'App ID de votre application (requis pour le compte)
DERIV_API_TOKEN=            # optionnel : token « pat_… » pour le solde et les contrats
# DERIV_ACCOUNT_APP_ID=     # App ID réservé au compte si DERIV_APP_ID reste à 1089
# DERIV_ACCOUNT_TYPE=demo   # demo (défaut) ou real ; DERIV_ACCOUNT_ID=DOT… pour un compte précis
ALLOWED_ORIGINS=["http://localhost:5173","http://localhost:3000"]
# DERIV_WS_URL=wss://api.derivws.com/trading/v1/options/ws/public   (valeur par défaut)
# DERIV_DEBUG_RAW=1          # journaliser chaque message brut Deriv
```

### Connecter le compte Deriv (nouvelle API)

Deriv a remplacé l'ancienne autorisation par WebSocket. Il faut désormais, sur **developers.deriv.com** :

1. **Dashboard → Apps** : enregistrer une application de type **PAT** → noter son **App ID** ;
2. **API tokens** : créer un token `pat_…` (droits *Account management* + *Trade*), après l'application.

Le serveur liste les comptes (`GET /trading/v1/options/accounts`, en-têtes `Authorization: Bearer` + `Deriv-App-ID`), demande une URL à code unique (`POST …/accounts/{id}/otp`), puis lit `balance`, `portfolio`, `proposal_open_contract` et `statement` sur ce WebSocket. Seuls les comptes **Options / Deriv Trader** sont visibles : pas les comptes MT5.

### Volumes MT5

`frontend/src/utils/lots.ts` contient le volume minimum, le pas, le maximum et la taille de contrat de chaque actif (tableaux publics 2026, pas un document officiel Deriv ; en cas de désaccord, le minimum le plus élevé est retenu). Ils sont modifiables dans **Paramètres → Volumes MT5** : à vérifier dans MT5 (Market Watch → Spécification). Le volume conseillé = risque ÷ (distance au stop × contrat), arrondi vers le bas au pas ; si le minimum impose un risque plus élevé, l'interface l'indique en rouge.

> ⚠️ Ne jamais versionner `backend/.env` ni partager le token. `*.db`, `backend/data/cache/` et `.claude/settings/` sont exclus par `.gitignore`.

### `frontend/.env.local`

```env
VITE_WS_URL=ws://localhost:8000      # URL du backend, sans /market/ws
```

### Production

- **Backend** : Render (`render.yaml`), commande `uvicorn app.main:app --host 0.0.0.0 --port $PORT`. Renseigner `DERIV_API_TOKEN` (et l'App ID de l'application) dans le tableau de bord Render.
- **Frontend** : Vercel (`frontend/vercel.json`). Les domaines `*.vercel.app` sont autorisés par CORS.

---

## Feuille de route

| Étape | Statut |
|-------|--------|
| Données temps réel, indicateurs, analyse multi-timeframe | ✅ |
| Flux de décision pro (contexte, confirmation, verrou, invalidation) | ✅ |
| Multi-actifs, plan de position, FVG / SMC | ✅ |
| Compte Deriv, journal de forward test, backtester | ✅ |
| Refonte : performance, Terminal, Scanner, Paramètres, alertes, PWA | ✅ |
| Pondération des stratégies et seuils élevés | ✅ |
| Volumes MT5 conformes, compte Deriv via la nouvelle API | ✅ |
| 6 stratégies fusionnées (Volatilité, SMC ajoutées ; P2dro optionnelle) | ✅ |
| Tests Boom/Crash/Step, consensus sur fenêtre glissante | 🔲 |
| Comptes utilisateurs, exécution automatique | 🔲 |
