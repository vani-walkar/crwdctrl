import { useEffect, useRef, useState } from 'react'
import L from 'leaflet'
import { LocateFixed } from 'lucide-react'
import { money, type Hub, type HubId, type Role } from '../lib/gameRules'

const campus: L.LatLngTuple = [19.1335, 72.915]
const demoCoordinates: Record<HubId, L.LatLngTuple> = {
  H1: [19.1319, 72.9144],
  H2: [19.1341, 72.9144],
  H3: [19.1334, 72.9154],
  H4: [19.1334, 72.9136],
  H5: [19.1349, 72.9154],
  H6: [19.1325, 72.9163],
}

interface Props {
  hubs: Hub[]
  role?: Role
  targetHubId?: HubId
  onSelectHub: (id: HubId) => void
  configuredOnly?: boolean
}

export default function CampusMap({ hubs, role, targetHubId, onSelectHub, configuredOnly = false }: Props) {
  const container = useRef<HTMLDivElement>(null)
  const map = useRef<L.Map | null>(null)
  const fittedPins = useRef('')
  const [position, setPosition] = useState<L.LatLngTuple | null>(null)
  const [tilesUnavailable, setTilesUnavailable] = useState(false)
  const [gpsPending, setGpsPending] = useState(Boolean(navigator.geolocation))

  useEffect(() => {
    if (!container.current) return
    const instance = L.map(container.current, { scrollWheelZoom: false }).setView(campus, 16)
    const tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    })
    tiles.on('tileerror', () => setTilesUnavailable(true))
    tiles.on('tileload', () => setTilesUnavailable(false))
    tiles.addTo(instance)
    map.current = instance
    return () => {
      instance.remove()
      map.current = null
      fittedPins.current = ''
    }
  }, [])

  useEffect(() => {
    const instance = map.current
    if (!instance) return
    const markers = L.layerGroup().addTo(instance)
    const pins: L.LatLngTuple[] = []
    hubs.forEach((hub) => {
      const location: L.LatLngTuple | undefined = hub.coordinates
        ? [hub.coordinates.latitude, hub.coordinates.longitude]
        : configuredOnly ? undefined : demoCoordinates[hub.id]
      if (!location) return
      pins.push(location)
      const offline = hub.status === 'offline'
      const target = !offline && role === 'CHOR' && hub.id === targetHubId
      const heat = !offline && role === 'POLICE' && hub.vaultPool > 0
      const pin = document.createElement('span')
      pin.textContent = hub.id
      const tooltip = document.createElement('span')
      tooltip.textContent = `${hub.name}${offline ? ' · Offline' : ''}${target ? ' · Clue target' : ''}${heat ? ` · ${money.format(hub.vaultPool)} vault pool` : ''}`
      L.marker(location, {
        title: tooltip.textContent,
        icon: L.divIcon({
          className: `hub-pin${offline ? ' pin-offline' : ''}${target ? ' pin-target' : ''}${heat ? ' pin-heat' : ''}`,
          html: pin,
          iconSize: [36, 36],
        }),
      }).bindTooltip(tooltip, { direction: 'top' })
        .on('click', () => onSelectHub(hub.id))
        .addTo(markers)
    })
    const pinKey = JSON.stringify(pins)
    if (configuredOnly && pins.length && fittedPins.current !== pinKey) {
      instance.fitBounds(L.latLngBounds(pins), { padding: [24, 24], maxZoom: 17 })
      fittedPins.current = pinKey
    }
    return () => { markers.remove() }
  }, [hubs, role, targetHubId, onSelectHub, configuredOnly])

  useEffect(() => {
    if (!navigator.geolocation) return
    const watchId = navigator.geolocation.watchPosition(
      ({ coords }) => {
        setPosition([coords.latitude, coords.longitude])
        setGpsPending(false)
      },
      () => {
        setPosition(null)
        setGpsPending(false)
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 12000 },
    )
    return () => navigator.geolocation.clearWatch(watchId)
  }, [])

  useEffect(() => {
    if (!map.current || !position) return
    const dot = L.circleMarker(position, {
      radius: 7, className: 'gps-dot', weight: 3, fillOpacity: 1,
    }).bindTooltip('Your location').addTo(map.current)
    return () => { dot.remove() }
  }, [position])

  return (
    <section className="card map-card">
      <div className="section-heading map-heading">
        <h2>Campus map</h2>
        <button className={position ? 'pill active gps' : 'pill neutral gps'} type="button"
          disabled={!position} onClick={() => position && map.current?.panTo(position)}>
          <LocateFixed size={13} aria-hidden="true" /> {position ? 'GPS Live' : gpsPending ? 'Locating…' : 'GPS Off'}
        </button>
      </div>
      <div className="map" ref={container} role="region" aria-label="Campus hub map" />
      {tilesUnavailable && <p className="map-note">Map tiles are unavailable. Hub pins are still selectable.</p>}
    </section>
  )
}
