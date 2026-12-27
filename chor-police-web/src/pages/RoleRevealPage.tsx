import { ArrowRight } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { Link } from 'react-router-dom'
import { useGame } from '../context/GameContext'
import type { Role } from '../lib/gameRules'

const roleBriefings: Record<Role, { name: string; description: string }> = {
  CHOR: {
    name: 'Chor',
    description: 'Scan an active hub to earn cash and unlock a clue. Follow it to the marked hub and scan again to claim the vault.',
  },
  POLICE: {
    name: 'Police',
    description: 'Scan active hubs to score busts. Look for vault heat on the map to find and raid hubs holding cash.',
  },
}

export default function RoleRevealPage() {
  const { room, isDuoApi } = useGame()
  const role = room?.role
  const briefing = role ? roleBriefings[role] : undefined
  const heading = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    heading.current?.focus()
  }, [role])

  if (!room?.squad) return <div className="page"><section className="card"><Link to="/">Join a squad from the lobby</Link></section></div>
  if (isDuoApi) return (
    <div className="page"><section className="card">
      <h1>Room {room.code}</h1>
      <h2>{room.squad.name}</h2>
      <p role="status">{room.squad.members?.length === 2 ? 'Your duo is ready.' : 'Waiting for your teammate to join.'}</p>
      <ul>{room.squad.members?.map(({ displayName }, index) => <li key={index}>{displayName}</li>)}</ul>
      <p>Match play is unavailable in the Duo API.</p>
    </section></div>
  )
  if (!briefing) return <div className="page"><section className="card"><h1>Room {room.code}</h1><p role="status">Waiting for the host to start the match.</p><ul>{room.squads.map(({ name }) => <li key={name}>{name}</li>)}</ul></section></div>

  return (
    <div className="page">
      <section className="card role-reveal">
        <div className="page-title">
          <p>Your role</p>
          <h1 ref={heading} tabIndex={-1}>{briefing.name}</h1>
        </div>
        <p className="role-description">{briefing.description}</p>
        <Link className="button primary" to="/play">Continue to play <ArrowRight size={19} aria-hidden="true" /></Link>
      </section>
    </div>
  )
}
