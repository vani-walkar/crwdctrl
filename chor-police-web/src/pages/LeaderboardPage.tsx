import { useGame } from '../context/GameContext'
import { money } from '../lib/gameRules'

const rivals = [
  { name: 'Midnight Relay', totalCash: 1850, steals: 5, busts: 2, raids: 1 },
  { name: 'Quad Patrol', totalCash: 1420, steals: 3, busts: 4, raids: 1 },
  { name: 'Gatecrashers', totalCash: 850, steals: 2, busts: 1, raids: 0 },
]

export default function LeaderboardPage() {
  const { squad } = useGame()
  const standings = [{ ...squad, current: true }, ...rivals.map((rival) => ({ ...rival, current: false }))]
    .sort((a, b) => b.totalCash - a.totalCash)

  return (
    <div className="page">
      <div className="page-title"><h1>Leaderboard</h1><p>Squad standings by total cash</p></div>
      <ol className="standings">
        {standings.map((team, index) => (
          <li key={team.name} className={team.current ? 'card standing current' : 'card standing'}>
            <div className="section-heading">
              <div className="inline"><span className="rank">{index + 1}</span><h2>{team.name}</h2></div>
              <strong className="cash">{money.format(team.totalCash)}</strong>
            </div>
            <div className="badges">
              {team.current && <span className="pill squad">Your squad</span>}
              <span className="pill neutral">{team.steals} steals</span>
              <span className="pill neutral">{team.busts} busts</span>
              <span className="pill neutral">{team.raids} raids</span>
            </div>
          </li>
        ))}
      </ol>
    </div>
  )
}
