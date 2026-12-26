import { useGame } from '../context/GameContext'
import { money } from '../lib/gameRules'

export default function LeaderboardPage() {
  const { room } = useGame()
  const standings = (room?.squads ?? []).map((squad) => ({ ...squad, current: squad.name === room?.squad?.name }))
    .sort((a, b) => b.totalCash - a.totalCash)

  return (
    <div className="page">
      <div className="page-title"><h1>Leaderboard</h1><p>Squad standings by total cash</p></div>
      {!standings.length && <p className="notice">Standings appear when squads join a room.</p>}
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
