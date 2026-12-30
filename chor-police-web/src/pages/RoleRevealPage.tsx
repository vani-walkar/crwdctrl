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

const duoBriefings: Record<Role, string> = {
  CHOR: 'Scan with your teammate within 10 seconds to start a steal. When the timer completes, follow your private clue and use its PIN to deposit the cash.',
  POLICE: 'Scan with your teammate within 10 seconds to bust a Chor squad or raid a vault. An empty scan freezes your squad for 45 seconds.',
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
  if (room.status === 'finished') return <div className="page"><section className="card"><h1>Match complete</h1><Link to="/leaderboard">View final standings</Link></section></div>
  if (isDuoApi && !briefing) return (
    <div className="page"><section className="card">
      <h1>Room {room.code}</h1>
      <h2>{room.squad.name}</h2>
      <p role="status">{room.squad.members?.length === 2 ? 'Your duo is ready.' : 'Waiting for your teammate to join.'}</p>
      <ul>{room.squad.members?.map(({ displayName }, index) => <li key={index}>{displayName}</li>)}</ul>
      <p>Waiting for the host to start the match.</p>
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
        <p className="role-description">{isDuoApi && role ? duoBriefings[role] : briefing.description}</p>
        <Link className="button primary" to="/play">Continue to play <ArrowRight size={19} aria-hidden="true" /></Link>
      </section>
    </div>
  )
}
