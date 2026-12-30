import { useGame } from '../context/GameContext'
import { money } from '../lib/gameRules'

export default function LeaderboardPage() {
  const { room } = useGame()
  const standings = (room?.squads ?? []).map((squad) => ({ ...squad, current: squad.name === room?.squad?.name }))
    .sort((a, b) => b.totalCash - a.totalCash)
  const winners = room?.status === 'finished' ? standings.filter(({ totalCash }) => totalCash === standings[0]?.totalCash) : []

  return (
    <div className="page">
      <div className="page-title"><h1>{room?.status === 'finished' ? 'Final standings' : 'Leaderboard'}</h1><p>Squad standings by total cash</p></div>
      {winners.length > 0 && <p className="notice">{winners.length === 1 ? 'Winner' : 'Tied for first'} · {winners.map(({ name }) => name).join(', ')}</p>}
      {!standings.length && <p className="notice">Standings appear when squads join a room.</p>}
      <ol className="standings">
        {standings.map((team) => (
          <li key={team.name} className={team.current ? 'card standing current' : 'card standing'}>
            <div className="section-heading">
              <div className="inline"><span className="rank">{standings.findIndex(({ totalCash }) => totalCash === team.totalCash) + 1}</span><h2>{team.name}</h2></div>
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
