import { ArrowLeftRight, RotateCcw } from 'lucide-react'
import { useGame } from '../context/GameContext'
import { money } from '../lib/gameRules'
import { HubBadges, useClock } from '../components/HubBadges'
import HostIssueReports from '../components/HostIssueReports'

export default function HostPage() {
  const { hubs, half, role, message, resetCooldowns, swapRoles } = useGame()
  const now = useClock()
  const total = hubs.reduce((sum, hub) => sum + hub.vaultPool, 0)

  return (
    <div className="page">
      <div className="page-title"><h1>Host controls</h1><p>Half {half} of 2 · Squad role {role}</p></div>
      <section className="card">
        <h2>Match controls</h2>
        <div className="host-actions">
          <button className="button secondary" onClick={resetCooldowns}><RotateCcw size={17} /> Reset cooldowns</button>
          <button className="button primary" onClick={swapRoles} disabled={half === 2}>
            <ArrowLeftRight size={17} /> {half === 2 ? 'Roles swapped' : 'Simulate halftime'}
          </button>
        </div>
        {message && <p className="notice" role="status">{message}</p>}
      </section>
      <HostIssueReports />
      <section className="card">
        <div className="section-heading"><h2>Campus hubs</h2><span className="pill heat">{money.format(total)} in vaults</span></div>
        <ul className="host-hubs">
          {hubs.map((hub) => (
            <li key={hub.id}>
              <div className="section-heading"><strong>{hub.id} · {hub.name}</strong><strong>{money.format(hub.vaultPool)}</strong></div>
              <HubBadges hub={hub} now={now} />
            </li>
          ))}
        </ul>
      </section>
    </div>
  )
}
