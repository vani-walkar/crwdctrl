import { useEffect, useState } from 'react'
import { BrowserRouter, NavLink, Route, Routes } from 'react-router-dom'
import { Crosshair, Flag, Moon, Radio, SlidersHorizontal, Sun, Trophy } from 'lucide-react'
import { GameProvider, useGame } from './context/GameContext'
import LobbyPage from './pages/LobbyPage'
import RoleRevealPage from './pages/RoleRevealPage'
import PlayPage from './pages/PlayPage'
import LeaderboardPage from './pages/LeaderboardPage'
import HostPage from './pages/HostPage'

const links = [
  { to: '/', label: 'Lobby', icon: Flag },
  { to: '/play', label: 'Play', icon: Crosshair },
  { to: '/leaderboard', label: 'Ranks', icon: Trophy },
  { to: '/host', label: 'Host', icon: SlidersHorizontal },
]

function GameConnection() {
  const { connectionError, reconnect } = useGame()
  return connectionError && (
    <div className="card" role="status">
      <p>{connectionError}</p>
      <button className="button secondary" onClick={reconnect}>Reconnect</button>
    </div>
  )
}

export default function App() {
  const [dark, setDark] = useState(() => localStorage.getItem('chor-police-theme') === 'dark')

  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
    localStorage.setItem('chor-police-theme', dark ? 'dark' : 'light')
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#1C1E1E' : '#F5F6FB')
  }, [dark])

  return (
    <GameProvider>
      <BrowserRouter>
        <div className="shell">
          <header className="topbar">
            <NavLink to="/" className="wordmark">
              <span className="logo"><Radio size={19} aria-hidden="true" /></span>
              Chor-Police
            </NavLink>
            <span className="brand-badge">CrwdCtrl</span>
            <button className="icon-button theme-toggle" type="button" onClick={() => setDark(!dark)}
              aria-label={dark ? 'Switch to light theme' : 'Switch to dark theme'}>
              {dark ? <Sun size={19} /> : <Moon size={19} />}
            </button>
          </header>
          <main>
            <GameConnection />
            <Routes>
              <Route path="/" element={<LobbyPage />} />
              <Route path="/role" element={<RoleRevealPage />} />
              <Route path="/play" element={<PlayPage />} />
              <Route path="/leaderboard" element={<LeaderboardPage />} />
              <Route path="/host" element={<HostPage />} />
              <Route path="*" element={<LobbyPage />} />
            </Routes>
          </main>
          <nav className="bottom-nav" aria-label="Main navigation">
            {links.map(({ to, label, icon: Icon }) => (
              <NavLink end={to === '/'} to={to} key={to}>
                <Icon size={20} aria-hidden="true" />
                <span>{label}</span>
              </NavLink>
            ))}
          </nav>
        </div>
      </BrowserRouter>
    </GameProvider>
  )
}
