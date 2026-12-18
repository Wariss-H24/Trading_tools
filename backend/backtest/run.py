"""
Script CLI du backtester.

Usage (depuis backend/) :
  python -m backtest.run
  python -m backtest.run --symbol 1HZ50V --days 60 --cost 0.02
  python -m backtest.run --symbol R_50 --days 90 --refresh

Options :
  --symbol   Symbole Deriv (défaut : 1HZ50V — accessible en démo)
  --days     Nombre de jours d'historique (défaut : 90)
  --cost     Commission Multipliers en % (défaut : 0.02)
  --refresh  Forcer le re-téléchargement des données (ignore le cache)
  --no-null  Désactiver le test nul (plus rapide)
  --min-score       Score minimum pour entrer (75-95, défaut 80)
  --min-consensus   Stratégies d'accord minimum (3-6, défaut 3)
  --min-rr          Ratio gain / risque minimum (1-5, défaut 2)
  --no-guard        Ignorer la garde « volatilité extrême » du direct
  --disable         Stratégies ignorées, séparées par des virgules (ex : p2dro,smc)
"""

import argparse
import logging
import sys
from pathlib import Path

# Ajouter backend/ au path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s  %(levelname)-7s  %(message)s",
    datefmt="%H:%M:%S",
)
logger = logging.getLogger(__name__)


def main():
    parser = argparse.ArgumentParser(description="Backtester Deriv AI Trading Assistant")
    parser.add_argument("--symbol",  default="1HZ50V", help="Symbole Deriv")
    parser.add_argument("--days",    type=int, default=90, help="Jours d'historique")
    parser.add_argument("--cost",    type=float, default=0.02, help="Commission %% (ex: 0.02)")
    parser.add_argument("--refresh", action="store_true", help="Forcer re-téléchargement")
    parser.add_argument("--no-null", action="store_true", help="Désactiver test nul")
    parser.add_argument("--min-score", type=int, default=None,
                        help="Score minimum pour entrer (75-95, défaut 80)")
    parser.add_argument("--min-consensus", type=int, default=None,
                        help="Stratégies d'accord minimum (3-6, défaut 3)")
    parser.add_argument("--min-rr", type=float, default=None,
                        help="Ratio gain / risque minimum (1-5, défaut 2)")
    parser.add_argument("--no-guard", action="store_true",
                        help="Ignorer la garde « volatilité extrême » du direct")
    parser.add_argument("--disable", default="",
                        help="Stratégies à ignorer, séparées par des virgules "
                             "(trend_pullback,breakout_retest,multi_timeframe,volatility_breakout,smc,p2dro)")
    args = parser.parse_args()

    cost_pct = args.cost / 100.0

    # Réglages du consensus (mêmes règles que Paramètres → Stratégies)
    from app.analysis.strategies import config as strat_config
    cfg_data: dict = {}
    if args.min_score is not None:
        cfg_data["min_score"] = args.min_score
    if args.min_consensus is not None:
        cfg_data["min_consensus"] = args.min_consensus
    if args.min_rr is not None:
        cfg_data["min_rr"] = args.min_rr
    disabled = [k.strip() for k in args.disable.split(",") if k.strip()]
    if disabled:
        cfg_data["enabled"] = {k: False for k in disabled}
    try:
        cfg = strat_config.from_dict(cfg_data)
    except ValueError as e:
        logger.error(f"Réglages invalides : {e}")
        sys.exit(1)
    strat_config.set_config(cfg)
    logger.info(
        f"Stratégies : consensus ≥ {cfg.min_consensus}, score ≥ {cfg.min_score}, "
        f"ratio min 1:{cfg.min_rr:g}, "
        f"ignorées={disabled or 'aucune'}"
    )

    logger.info(f"Backtest : symbol={args.symbol}  days={args.days}  cost={args.cost}%")

    # ── 1. Récupération des données ──
    logger.info("Étape 1/3 : Récupération des bougies M1...")
    from backtest.data_fetcher import fetch_and_build
    try:
        candles_by_gran = fetch_and_build(args.symbol, args.days, args.refresh)
    except RuntimeError as e:
        logger.error(f"Erreur fetch : {e}")
        sys.exit(1)

    m1_count = len(candles_by_gran.get(60, []))
    logger.info(f"  {m1_count:,} bougies M1 chargées")

    # ── 2. Backtest principal ──
    logger.info("Étape 2/3 : Backtest en cours (peut prendre quelques minutes)...")
    from backtest.engine import run_backtest, run_null_test
    result = run_backtest(
        candles_by_gran=candles_by_gran,
        symbol=args.symbol,
        cost_pct=cost_pct,
        ignore_unstable=args.no_guard,
    )
    logger.info(
        f"  Terminé : {len(result.signal_trades)} signaux détectés "
        f"sur {result.days} jours"
    )

    # ── 3. Test nul ──
    null_trades = None
    if not args.no_null and result.signal_trades:
        logger.info("Étape 3/3 : Test nul (marche aléatoire)...")
        null_trades = run_null_test(result, candles_by_gran, args.symbol, cost_pct)
        result.null_trades = null_trades
        logger.info(f"  {len(null_trades)} trades nuls simulés")
    else:
        logger.info("Étape 3/3 : Test nul ignoré (--no-null ou 0 signaux)")

    # ── 4. Rapport ──
    from backtest.report import print_report
    print_report(result, null_trades)


if __name__ == "__main__":
    main()
