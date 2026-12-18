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
  const { role } = useGame()
  const briefing = roleBriefings[role]
  const heading = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    heading.current?.focus()
  }, [])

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
