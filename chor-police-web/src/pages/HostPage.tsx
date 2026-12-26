import { ArrowLeftRight, RotateCcw } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useGame } from '../context/GameContext'
import { money, remainingTime } from '../lib/gameRules'
import { HubBadges, useClock } from '../components/HubBadges'
import HostIssueReports from '../components/HostIssueReports'

export default function HostPage() {
  const { room, hubs, ready, message, createRoom, startRoom, resetCooldowns, swapRoles } = useGame()
  const [creating, setCreating] = useState(false)
  const now = useClock()
  const total = hubs.reduce((sum, hub) => sum + hub.vaultPool, 0)

  async function create() {
    setCreating(true)
    try { await createRoom() } finally { setCreating(false) }
  }

  return (
    <div className="page">
      <div className="page-title"><h1>Host controls</h1></div>
      <section className="card">
        {!room && <button className="button primary" disabled={!ready || creating} onClick={() => void create()}>Create room</button>}
        {room && !room.isHost && <p>Leave your current room to host a game.</p>}
        {room?.isHost && (
          <>
            <h2>Room {room.code}</h2>
            <p>Share this join code with your squads.</p>
            <ul>{room.squads.map(({ name }) => <li key={name}>{name}</li>)}</ul>
            {room.status === 'lobby' && (
              <>
                <p id="start-requirement" role="status">
                  {room.squads.length} squads joined. A match needs at least two squads in addition to the host.
                </p>
                <div className="host-actions">
                  {import.meta.env.DEV && !import.meta.env.VITE_FIREBASE_API_KEY && (
                    <Link className="button secondary" to={`/?code=${room.code}`} target="_blank" rel="noopener">
                      Open player lobby in a new tab
                    </Link>
                  )}
                  <button className="button primary" aria-describedby="start-requirement"
                    disabled={!ready || room.squads.length < 2} onClick={() => void startRoom()}>
                    Start match
                  </button>
                </div>
              </>
            )}
            {room.status === 'finished' && <p>Match complete.</p>}
            {room.status === 'started' && (
              <>
                <p>Half {room.half} of 2 · {remainingTime(room.deadline, now)} left</p>
                <div className="host-actions">
                  <button className="button secondary" onClick={resetCooldowns} disabled={!ready}><RotateCcw size={17} /> Reset cooldowns</button>
                  <button className="button primary" onClick={swapRoles} disabled={!ready || room.half === 2}><ArrowLeftRight size={17} /> Start second half</button>
                </div>
              </>
            )}
          </>
        )}
        {message && <p className="notice" role="status">{message}</p>}
      </section>
      {room?.isHost && (
        <>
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
        </>
      )}
    </div>
  )
}
