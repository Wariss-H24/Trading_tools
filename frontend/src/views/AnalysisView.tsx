import { ConfirmationCard } from '../components/ConfirmationCard'
import { DecisionBanner } from '../components/DecisionBanner'
import { FVGPanel } from '../components/FVGPanel'
import { MarketContextCard } from '../components/MarketContextCard'
import { MTFPanel } from '../components/MTFPanel'
import { PendingOrdersCard } from '../components/PendingOrdersCard'
import { MarketHero } from '../components/dashboard/MarketHero'
import { SignalCard } from '../components/SignalCard'
import { StrategiesPanel } from '../components/StrategiesPanel'
import { TickFeed } from '../components/TickFeed'
import { useMarketStore } from '../store/marketStore'
import { useSettings } from '../store/settingsStore'

export function AnalysisView() {
  const analysis = useMarketStore(s => s.analysis)
  const minScore = useSettings(s => s.strategies.min_score)

  const sigType = analysis?.signal.type ?? 'WAIT'
  const signalWeak = !analysis || sigType === 'NEUTRAL' || sigType === 'WAIT' || analysis.signal.confidence < minScore

  return (
    <div className="space-y-4">
      <DecisionBanner />

      <MarketHero />

      <div className="grid grid-cols-1 lg:grid-cols-5 gap-4 items-start">
        <div className="lg:col-span-2"><SignalCard /></div>
        <div className="lg:col-span-3"><MTFPanel /></div>
      </div>

      {signalWeak && <PendingOrdersCard />}

      <FVGPanel />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
        <MarketContextCard />
        <ConfirmationCard />
      </div>

      <StrategiesPanel />

      <TickFeed />
    </div>
  )
}

