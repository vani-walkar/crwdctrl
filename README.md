Build the remaining frontend for the **Chor-Police** React + TypeScript + Vite PWA (`chor-police-web/`), styled to match the **CrwdCtrl** (`crwdctrl.in`) visual identity.

### Visual & Theme Direction (CrwdCtrl Style)
- **Light Mode Default + Theme Toggle:** Default to a clean, bright campus-platform light palette (off-white/crisp white surfaces, subtle neutral borders, dark ink text, and vibrant fest/event accent badges) with a toggle so players or hosts can switch to dark mode if preferred.
- **Fest & Event Card Language:** Use structured cards, clean rounded corners, pill badges for hub status/roles (`CHOR`, `POLICE`, `ACTIVE`, `VAULT HEAT`, `OFFLINE`, `COOLDOWN`), and clear hierarchy—avoiding heavy terminal/debug styling.
- **Outdoor Daylight Legibility:** Keep status counters (`₹` cash, timers, active clues, PIN prompts) bold and scannable in bright sunlight.

### Rules & Context
- Follow the **Unified 6-Hub Model** already defined in `src/lib/gameRules.ts` and `src/context/GameContext.tsx`. Do not reintroduce fixed Bank/Vault hub types.
- Keep all mock state and action signatures inside `src/context/GameContext.tsx` intact so we can swap the internals to Socket.io later without rewriting UI components.
- Design mobile-first (max-width `448px` centered column on desktop, full-width on mobile).
- Do not add backend, Firebase, or Socket.io code in this step.

### Tasks (in order)

1. **Install missing packages (if not already installed):**
   - `react-router-dom`, `lucide-react`, `leaflet`, `@types/leaflet`, `html5-qrcode`, and `vite-plugin-pwa` (dev dependency).

2. **Set Up CrwdCtrl-Inspired Theme Tokens & Light/Dark Toggle:**
   - Define clean semantic CSS variables or Tailwind classes supporting a crisp light-first CrwdCtrl aesthetic (light background, white cards, subtle borders, bold primary accent, emerald for active clue targets, violet/amber for vault heat & surge states) with a quick theme toggle in the top header.

3. **Wire Routing & Bottom Navigation (`src/App.tsx`):**
   - Wrap the app in `<GameProvider>` and `<BrowserRouter>`.
   - Add routes for `/` (`LobbyPage`), `/play` (`PlayPage`), `/leaderboard` (`LeaderboardPage`), and `/host` (`HostPage`).
   - Add a clean top bar (with `Chor-Police` + `CrwdCtrl` badge and theme toggle) and a fixed bottom navigation bar with links to all 4 pages.

4. **Create `src/components/CampusMap.tsx`:**
   - Render a Leaflet map centered on campus with pins for `H1`–`H6` using placeholder coordinates (easy to swap later).
   - Style pins and badges clearly on the map: **offline** (muted slate), **Chor's assigned Vault target** (emerald highlight), **Police heat ring** when `vaultPool > 0` (accent ring + tooltip showing `₹` pool), default active hub (brand accent).
   - Show the user's live GPS dot via `navigator.geolocation.watchPosition` with a compact status pill (`GPS Live` / `GPS Off`).

5. **Create Camera & Issue Modals:**
   - `src/components/QrScannerModal.tsx`: Live QR reader using `html5-qrcode` that parses `CHORPOLICE:H1`..`H6` and passes the hub ID to `scanHub()`. Include a clear close/cancel control.
   - `src/components/ReportIssueModal.tsx`: Lets the player attach/capture a photo (`<input type="file" accept="image/*" capture="environment" />`) and submit a tamper report for a hub via `reportIssue(hubId)`.

6. **Update `src/pages/PlayPage.tsx`:**
   - Embed `<CampusMap />` above the hub cards (passing `targetHubId={activeClue?.targetHubId}` and `onSelectHub`).
   - Add a button to open `<QrScannerModal />` while keeping the `H1`–`H6` simulator buttons available for fast local testing.
   - Update hub card status checks to use the unified model (`hub.status === 'offline'`, `hub.activeTimers.length > 0`, and `hub.vaultPool > 0`).
   - Wire each hub's **Report Hub Issue** button to open `<ReportIssueModal />`.

7. **Build Remaining Pages:**
   - `src/pages/LobbyPage.tsx`: Join code input, squad name card, role split summary (`60% Chors / 40% Police`, 2x35m halves), and primary CTA to enter `/play`.
   - `src/pages/LeaderboardPage.tsx`: Unified `₹` leaderboard cards displaying the current squad's `totalCash`, `steals`, `busts`, and `raids` badges alongside mock rival squads.
   - `src/pages/HostPage.tsx`: Host control cards to call `resetCooldowns()`, inspect hub statuses/`vaultPool` totals, and trigger a halftime role swap simulation.

8. **Configure PWA:**
   - Add `public/manifest.json` (name: `Chor-Police · CrwdCtrl`, standalone display, light/brand theme colors, placeholder icon paths).
   - Update `vite.config.ts` with `vite-plugin-pwa` so the app is installable on mobile.

### Output Requirements
- Verify `npm run build` succeeds with zero TypeScript errors.
- Keep all components clean, small, and modular so this repo can be mounted later.

## Game API

The [Chor-Police Duo API](server/README.md) contains the current game setup, campus hub configuration, deployment variables, and verification commands.

The [original Chor-Police Game API](chor-police-api/README.md) remains available for the earlier single-player-per-squad mode.


