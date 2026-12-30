import { ArrowUpRight, Flag } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useGame } from '../context/GameContext'
import { isLocalDemo } from '../lib/gameSocket'

export default function LobbyPage() {
  const [searchParams] = useSearchParams()
  const [code, setCode] = useState(() => {
    const inviteCode = searchParams.get('code')?.toUpperCase() ?? ''
    return /^[A-Z0-9]{6}$/.test(inviteCode) ? inviteCode : ''
  })
  const [name, setName] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [busy, setBusy] = useState(false)
  const { room, ready, message, joinRoom, leaveRoom, isDuoApi } = useGame()
  const navigate = useNavigate()

  async function join() {
    setBusy(true)
    try {
      if (await joinRoom(code, name, displayName)) navigate('/role')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="page">
      <section className="lobby-hero">
        <span className="hero-mark" aria-hidden="true"><Flag size={68} strokeWidth={1.4} /></span>
        <span className="hero-label"><span /> Campus game</span>
        <h1>Chor-<br />Police<span>.</span></h1>
      </section>
      <section className="card">
        {room ? (
          <>
            <h2>Room {room.code}</h2>
            <p>{room.squads.length} squads joined</p>
            <div className="host-actions">
              <Link className="button primary" to={room.isHost ? '/host' : '/role'}>
                {room.isHost ? 'Host controls' : 'View match'}
              </Link>
              <button className="button secondary" disabled={!isDuoApi && !ready} onClick={() => void leaveRoom()}>
                {isDuoApi ? 'Exit match view' : 'Leave room'}
              </button>
            </div>
          </>
        ) : (
          <>
            <h2>{isLocalDemo ? 'Local demo' : 'Join the game'}</h2>
            <form className="join-form" onSubmit={(event) => { event.preventDefault(); void join() }}>
              {!isLocalDemo && <><label htmlFor="join-code">Join code</label>
              <input id="join-code" value={code} onChange={(event) => setCode(event.target.value.toUpperCase())}
                maxLength={6} minLength={6} autoCapitalize="characters" autoComplete="off" required /></>}
              {isDuoApi && <>
                <label htmlFor="display-name">Player name</label>
                <input id="display-name" value={displayName} onChange={(event) => setDisplayName(event.target.value)}
                  maxLength={40} autoComplete="nickname" required />
              </>}
              <label htmlFor="squad-name">Squad name</label>
              <input id="squad-name" value={name} onChange={(event) => setName(event.target.value)}
                maxLength={40} aria-describedby={isDuoApi ? 'duo-squad-help' : undefined} required />
              {isDuoApi && <p id="duo-squad-help" className="muted">Use the same squad name as your teammate.</p>}
              <button className="button primary" type="submit" disabled={!ready || busy}>{isLocalDemo ? 'Play demo' : 'Join game'} <ArrowUpRight size={19} /></button>
            </form>
            <Link className="text-button" to="/host">Host a game</Link>
          </>
        )}
        {message && <p className="notice" role="status">{message}</p>}
      </section>
    </div>
  )
}
