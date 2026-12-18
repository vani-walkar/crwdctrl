import { ArrowUpRight, Flag } from 'lucide-react'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'

export default function LobbyPage() {
  const [code, setCode] = useState(() => sessionStorage.getItem('chor-police-join-code') ?? '')
  const navigate = useNavigate()

  return (
    <div className="page">
      <section className="lobby-hero">
        <span className="hero-mark" aria-hidden="true"><Flag size={68} strokeWidth={1.4} /></span>
        <span className="hero-label"><span /> Campus game</span>
        <h1>Chor-<br />Police<span>.</span></h1>
      </section>

      <section className="card">
        <h2>Join the game</h2>
        <form className="join-form" onSubmit={(event) => {
          event.preventDefault()
          const joinCode = code.trim()
          if (!joinCode) return
          sessionStorage.setItem('chor-police-join-code', joinCode)
          navigate('/role')
        }}>
          <label htmlFor="join-code">Join code</label>
          <input id="join-code" value={code} onChange={(event) => setCode(event.target.value.toUpperCase())}
            placeholder="Enter your event code" autoCapitalize="characters" autoComplete="off" required />
          <button className="button primary" type="submit">Enter play <ArrowUpRight size={19} /></button>
        </form>
      </section>
    </div>
  )
}
