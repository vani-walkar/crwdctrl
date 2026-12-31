import { ArrowLeftRight, RotateCcw } from 'lucide-react'
import { lazy, Suspense, useCallback, useState } from 'react'
import { Link } from 'react-router-dom'
import { useGame } from '../context/GameContext'
import { money, remainingTime, type HubId } from '../lib/gameRules'
import { HubBadges, useClock } from '../components/HubBadges'
import { actionCountdowns, CountdownList, squadCountdowns, surgeCountdown } from '../components/MatchTimers'
import HostIssueReports from '../components/HostIssueReports'
import { isLocalDemo } from '../lib/gameSocket'

const CampusMap = lazy(() => import('../components/CampusMap'))

export default function HostPage() {
  const { room, hubs, ready, message, issueReports, createRoom, startRoom, resetCooldowns, reopenHub, swapRoles, setSoloOverride, isDuoApi, serverTimeOffset } = useGame()
  const [creating, setCreating] = useState(false)
  const [reopeningHub, setReopeningHub] = useState<HubId>()
  const now = useClock() + serverTimeOffset
  const selectHub = useCallback((id: HubId) => document.getElementById(`host-hub-${id}`)?.scrollIntoView({ block: 'nearest' }), [])
  const total = hubs.reduce((sum, hub) => sum + hub.vaultPool, 0)
  const noPlayablePair = isDuoApi && room?.hasPlayableHubPair === false
  const canStart = Boolean(room && !noPlayablePair && room.squads.length >= 2 && (!isDuoApi || room.squads.every((squad) => squad.memberCount === 2 || squad.soloOverride)))
  const nameBySquad = new Map(room?.squads.flatMap(({ squadId, name }) => squadId ? [[squadId, name] as const] : []))
  const pendingHubs = new Set(issueReports.filter(({ status }) => status === 'pending').map(({ hubId }) => hubId))

  async function create() {
    setCreating(true)
    try { await createRoom() } finally { setCreating(false) }
  }

  async function reopen(id: HubId) {
    setReopeningHub(id)
    try { await reopenHub(id) } finally { setReopeningHub(undefined) }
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
            <p>{isLocalDemo ? 'Local demo with simulated squads.' : 'Share this join code with your squads.'}</p>
            <ul>{room.squads.map((squad) => {
              const { squadId, name, memberCount, members, soloOverride } = squad
              return (
              <li key={name}>
                {name}{isDuoApi && ` · ${memberCount}/2 players${members?.length ? ` · ${members.map(({ displayName }) => displayName).join(', ')}` : ''}`}
                {isDuoApi && squadId && room.status !== 'finished' && <button className="text-button" type="button"
                  aria-label={`Solo override for ${name}`} aria-pressed={Boolean(soloOverride)} disabled={!ready}
                  onClick={() => void setSoloOverride(squadId, !soloOverride)}>{soloOverride ? 'Solo override on' : 'Enable solo override'}</button>}
                {room.status === 'started' && <CountdownList entries={squadCountdowns(squad)} now={now} />}
              </li>
              )
            })}</ul>
            {room.status === 'lobby' && (
              <>
                <p id="start-requirement" role="status">
                  {isDuoApi ? `${room.squads.length} squads joined. Start with at least two squads, each with two players or a solo override.`
                    : `${room.squads.length} squads joined. A match needs at least two squads in addition to the host.`}
                </p>
                <div className="host-actions">
                  {!isLocalDemo && import.meta.env.DEV && !import.meta.env.VITE_FIREBASE_API_KEY && (
                    <Link className="button secondary" to={`/?code=${room.code}`} target="_blank" rel="noopener">
                      Open player lobby in a new tab
                    </Link>
                  )}
                  <button className="button primary" aria-describedby="start-requirement"
                    disabled={!ready || !canStart} onClick={() => void startRoom()}>
                    Start match
                  </button>
                </div>
              </>
            )}
            {room.status === 'finished' && <p>Match complete.</p>}
            {room.status === 'started' && (
              <>
                <p>Half {room.half} of 2 · {remainingTime(room.deadline, now)} left</p>
                <CountdownList entries={[surgeCountdown(room.goldenSurgeStartsAt, room.deadline, now)]} now={now} />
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
          <HostIssueReports now={now} />
          {isDuoApi && hubs.some(({ coordinates }) => coordinates) && (
            <Suspense fallback={<p role="status">Loading campus map…</p>}>
              <CampusMap hubs={hubs} onSelectHub={selectHub} configuredOnly />
            </Suspense>
          )}
          <section className="card">
            <div className="section-heading"><h2>Campus hubs</h2><span className="pill heat">{money.format(total)} in vaults</span></div>
            {noPlayablePair && room.status !== 'finished' && <p className="notice" role="status">
              No steal and deposit route is available. Reopen a repaired hub to restore an active pair at least two hub numbers apart.
            </p>}
            <ul className="host-hubs">
              {hubs.map((hub) => (
                <li key={hub.id} id={`host-hub-${hub.id}`}>
                  <div className="section-heading"><strong>{hub.id} · {hub.name}</strong><strong>{money.format(hub.vaultPool)}</strong></div>
                  {hub.zone && <p className="muted">{hub.zone}</p>}
                  <HubBadges hub={hub} now={now} />
                  <CountdownList entries={actionCountdowns(hub, nameBySquad)} now={now} />
                  {isDuoApi && room.status !== 'finished' && hub.status === 'offline' && !pendingHubs.has(hub.id) && (
                    <button className="button secondary" type="button" disabled={!ready || reopeningHub !== undefined}
                      onClick={() => void reopen(hub.id)}>{reopeningHub === hub.id ? 'Reopening…' : 'Reopen repaired hub'}</button>
                  )}
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
    </div>
  )
}
