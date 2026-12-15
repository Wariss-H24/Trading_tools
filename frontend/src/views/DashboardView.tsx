import { DecisionBanner } from '../components/DecisionBanner'
import { SignalCard } from '../components/SignalCard'
import { ChartPanel } from '../components/dashboard/ChartPanel'
import { MarketHero } from '../components/dashboard/MarketHero'
import { RiskCalculator } from '../components/dashboard/RiskCalculator'
import { PriceAlerts } from '../components/dashboard/PriceAlerts'
import { MTFTable } from '../components/MtfTable'
import { useMarketStore } from '../store/marketStore'

export function DashboardView() {
  const tf = useMarketStore(s => s.activeTimeframe)
  const setTf = useMarketStore(s => s.setActiveTimeframe)
  return (
    <div className="space-y-4">
      <DecisionBanner />
      <MarketHero />
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4 items-start">
        <div className="xl:col-span-2 space-y-4 min-w-0">
          <ChartPanel />
          <MTFTable onSelect={setTf} active={tf} />
          <PriceAlerts />
        </div>
        <div className="space-y-4 min-w-0">
          <SignalCard />
          <RiskCalculator />
        </div>
      </div>
    </div>
  )
}
