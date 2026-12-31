backend 
Build the authoritative backend for **Chor-Police (Duo Edition)** in a `/server` folder inside this repository (Node.js + Express + Socket.io + TypeScript + MongoDB Atlas + Firebase Admin Auth), designed for deployment on Railway, and wire the existing React + Vite frontend (`src/context/GameContext.tsx`) to use it cleanly.

### Core Rules & Game Config (`server/src/config/gameConfig.ts`)
- **Unified 6-Hub Model (`H1`–`H6`):** No fixed Bank/Vault hub types. Every active hub handles steals, deposits, busts, and vault raids dynamically based on squad state and active timers.
- **Duo Squads (2 players per squad):**
  - `playersPerSquad: 2`
  - `minQuorumScans: 2` (both distinct `userId`s must scan within `10_000ms` unless `squad.soloOverride === true`)
  - `quorumWindowMs: 10_000`
  - `chorRatio: 0.6` (60% Chor squads / 40% Police squads; roles swap at halftime)
- **Timers & Cooldowns:**
  - `stealDurationMs: 15_000` (base `₹300`, `1.5×` Reserve, `2×` Golden Surge)
  - `depositDurationMs: 20_000` (submit the numeric riddle answer to reveal the hub, then scan as a duo)
  - `getawayWindowMs: 10_000` (after either steal or deposit completes)
  - `hubCooldownMs: 4 * 60_000` (personal Chor hub cooldown)
  - `duplicateBustCooldownMs: 8 * 60_000` (per `(policeSquadId, chorSquadId)` pair)
  - `raidCooldownMs: 5 * 60_000` (per hub, raid capped at `₹400`)
  - `policeFreezeMs: 45_000` (false-scan freeze)
  - `baitBustPenaltyCash: 100` (deducted from `totalCash`, floor `0`, if busted mid-15s steal with `₹0` unbanked—or apply a `60_000ms` scanner freeze)
  - `halfDurationSec: 2100` (35 min × 2 halves = 70 min total)
- **Anti-Tamper Limit:**
  - `tamperLookbackMs: 60_000` (excludes squads with an active timer running on that hub)
- *(Note: GPS proximity / geofencing / velocity checks are intentionally omitted for now and can be added later as an optional middleware step.)*

---

### Part 1: Project Setup & Environment (`/server`)
1. Initialize TypeScript Node project in `/server`:
   - Dependencies: `express`, `socket.io`, `mongoose`, `firebase-admin`, `cors`, `dotenv`, `zod`.
   - Dev dependencies: `typescript`, `ts-node-dev`, `@types/node`, `@types/express`, `@types/cors`.
2. Add `server/.env.example`:
   - `PORT=4000`, `MONGODB_URI=`, `CLIENT_ORIGIN=http://localhost:5173`
   - `FIREBASE_PROJECT_ID=`, `FIREBASE_CLIENT_EMAIL=`, `FIREBASE_PRIVATE_KEY=`
   - `DEV_BYPASS_AUTH=true`, `DEV_SKIP_QUORUM=false` (must be strictly ignored/rejected when `NODE_ENV=production`).
3. Validate env vars with `zod` in `server/src/config/env.ts`.

---

### Part 2: Mongoose Models (`server/src/models/`)
1. **`Match.ts`:**
   - `matchId` (unique), `joinCode`, `status` (`lobby` | `half1` | `halftime` | `half2` | `ended`), `startedAt`, `halfDurationSec`, `goldenHubIds: string[]`, `createdBy`.
2. **`Hub.ts`:**
   - `matchId`, `hubId` (`H1`–`H6`), `name`, `zone`, `status` (`active` | `offline`), `isReserve`, `isGolden`, `vaultPool`, `raidCooldownUntil`, `lastScan: { squadId, at }`, `activeTimers: [{ timerId, squadId, kind: 'steal' | 'deposit', endsAt, payoutPreview, targetHubId, pinHash }]`.
   - Compound unique index on `{ matchId, hubId }`.
3. **`Squad.ts`:**
   - `matchId`, `squadId`, `name`, `role` (`chor` | `police`), `members: [{ userId, displayName }]`, `soloOverride: boolean` (default `false` — Host "Duo Override" if a teammate disconnects), `totalCash`, `unbankedCash`, `activeClue: { targetHubId, clueText, pinHash, pinExpiresAt } | null`, `getawayUntil`, `freezeUntil`, `hubCooldowns: Map<string, number>`, `recentBusts: Map<string, number>`, `stats: { steals, busts, raids }`.
4. **`ScanLog.ts`:**
   - `matchId`, `hubId`, `squadId`, `userId`, `role`, `action` (`quorum_ping` | `steal_start` | `deposit_start` | `bust` | `raid` | `freeze`), `createdAt`, `meta`.
   - Indexes: `{ matchId, hubId, createdAt: -1 }` (for 60s tamper lookback) and `{ matchId, squadId, hubId, action, createdAt: -1 }` (for 10s duo quorum check).
5. **`TamperReport.ts`:**
   - `matchId`, `hubId`, `reportedBySquadId`, `photoUrl`, `suspectSquadId`, `status` (`pending` | `approved` | `rejected` | `false_report`), `createdAt`.

---

### Part 3: Auth & Single-Session Socket Security (`server/src/middleware/`)
1. **`verifyAuth.ts`:**
   - Verify Firebase ID token on REST routes and Socket.io handshakes.
   - Support `x-dev-user-id` / socket `devUserId` only when `DEV_BYPASS_AUTH=true` and `NODE_ENV !== 'production'`.
2. **Single-Session Binding:**
   - Maintain a `userId -> socketId` map per match; if a player logs in on a second tab/phone, disconnect the previous socket cleanly so one player cannot spoof both duo accounts simultaneously.

---

### Part 4: Authoritative Game Engine (`server/src/services/gameEngine.ts`)
1. **Duo Quorum Helper (`checkDuoQuorum`):**
   - If `squad.soloOverride` or `DEV_SKIP_QUORUM` is true, allow immediately.
   - Otherwise, log a `quorum_ping` for `(squadId, hubId, userId)` and query `ScanLog` for distinct `userId`s from the same `squadId` at `hubId` within the last `10_000ms`.
   - If only 1 of 2 scanned so far, return `{ status: 'waiting_for_teammate', expiresInMs }` — **never** mutate `hub.activeTimers` until both teammates land within 10s.
2. **`handleChorScan({ matchId, hubId, squadId, userId, enteredPin })`:**
   - Reject if `hub.status === 'offline'`, match is not in `half1`/`half2`, `now < squad.freezeUntil`, or squad already has an active timer.
   - Run Duo Quorum check.
   - **If `unbankedCash === 0` (Steal Mode):** Verify `now >= hubCooldowns.get(hubId)`; push a `steal` timer (`endsAt = now + 15_000`) into `hub.activeTimers`.
   - **If `unbankedCash > 0` (Deposit Mode):** Require a solved clue and `hubId === activeClue.targetHubId`. Push a `deposit` timer (`endsAt = now + 20_000`) into `hub.activeTimers` after both scans qualify.
   - Update `hub.lastScan` and write `ScanLog`.
3. **`handlePoliceScan({ matchId, hubId, squadId, userId })` (Strict Atomic Priority):**
   - Reject if `hub.status === 'offline'` or `now < squad.freezeUntil`.
   - **Priority 1 — Direct Bust (Atomic):** Use MongoDB `findOneAndUpdate` / transaction to atomically clear matching `activeTimers` on `hubId` (and check squads with active `getawayUntil` at that hub). Skip any Chor squad still inside the 8-min `recentBusts` cooldown.
     - Seize `unbankedCash` and award `+1 Bust` **only to the winning Police request**.
     - If a busted Chor was mid-15s steal with `unbankedCash === 0`, apply `baitBustPenaltyCash` (`-₹100`, floored at `0`) so sacrificial bait steals carry a real cost.
   - **Priority 2 — Vault Raid (Atomic):** Else if `vaultPool > 0` and `now >= raidCooldownUntil`, atomically deduct `Math.min(vaultPool, 400)`, set `raidCooldownUntil = now + 5 * 60_000`, and award `+1 Raid`.
   - **Priority 3 — False-Scan Freeze:** Else set `squad.freezeUntil = now + 45_000`.
4. **Authoritative Tick Worker (`server/src/services/matchTicker.ts`):**
   - Poll active matches every `250ms–500ms` (using DB-stored `endsAt` so server restarts never break timers):
     - **Completed `steal`:** Compute payout (`₹300` * Reserve `1.5` or Golden `2`), credit `unbankedCash`, and set 4-min cooldown on `hubId`. Choose an active deposit hub at random whose number differs from the steal hub by at least two. Deal from the steal hub's shuffled riddle set and emit `private_clue` **only** to that Chor squad. Keep the answer hash on the server and reveal the destination after one teammate solves the riddle. Set `getawayUntil = now + 10_000`.
     - **Completed `deposit`:** Move `unbankedCash` into `totalCash`, increment `hub.vaultPool`, award `+1 Steal`, clear `activeClue`, set 4-min cooldown, set `getawayUntil = now + 10_000`.
     - **Golden Surge & Phase Transitions:** Activate `2×` Golden hubs in the final 10 minutes of each half; at `35:00` expire `unbankedCash`, swap `chor` ↔ `police`, reset cooldowns/freezes; at `70:00` end match and emit final leaderboard.
5. **`handleTamperReport({ matchId, hubId, squadId, photoUrl })`:**
   - Immediately set `hub.status = 'offline'` and reroute any squad's `activeClue` pointing to `hubId`.
   - Query `ScanLog` for the last `60_000ms` on `hubId`, **excluding any squad that currently has an active timer on that hub**.
   - Create `TamperReport` with `status: 'pending'` for host photo approval (`-50%` on approve, `-25%` false-report penalty if rejected or if a valid scan occurs within 60s).

---

### Part 5: REST Routes & Socket.io Events
- **REST (`server/src/routes/`):**
  - `GET /health`
  - `POST /api/matches` (create match & seed `H1`–`H6`)
  - `POST /api/matches/:joinCode/join` (join/create duo squad; cap `members.length` at `2`)
  - `GET /api/matches/:matchId/state` (role-filtered hydration snapshot)
  - `POST /api/matches/:matchId/host/start` | `/halftime` | `/reset-cooldowns` | `/squads/:squadId/solo-override` | `/reports/:reportId/resolve`
- **Socket.io (`server/src/socket/index.ts`):**
  - On connect: emit `server_time` (`{ now: Date.now() }`) for client clock-offset calculation.
  - Client → Server (with ack callbacks): `join_match`, `scan_hub`, `solve_clue`, `report_issue`.
  - Server → Client: `match_state`, `hub_updated`, `squad_updated`, `private_clue` (squad room only), `leaderboard_updated`, `notification`.

---

### Part 6: Frontend Wiring (`src/context/GameContext.tsx`)
- Preserve the existing `useGame()` interface and local mock fallback when `VITE_SOCKET_URL` is unset.
- When `VITE_SOCKET_URL` is set, connect via `socket.io-client`, compute `serverTimeOffset`, and route `scanHub`, `reportIssue`, and host actions to Socket.io / REST.
- Ensure `QrScannerModal.tsx` disables gallery/image-file upload (`html5-qrcode` live rear camera only).

---

### Step-by-Step Verification Checklist (Run & Report Results)
1. **Build Check:** `cd server && npm run build` and root `npm run build` pass with zero TypeScript errors.
2. **Boot & Health:** Start server locally with `DEV_BYPASS_AUTH=true`; confirm `GET /health` returns `{ ok: true }`.
3. **Duo Quorum Test:**
   - Join a Chor duo (`userA`, `userB`) and scan `H1` with only `userA` → confirm response is `waiting_for_teammate` and `H1.activeTimers` stays empty.
   - Scan `H1` with `userB` within 10s → confirm 15s `steal` timer starts on `H1`.
   - Test `soloOverride: true` on a disconnected squad → confirm single scan starts timer.
4. **Chor Full Loop + Clue Privacy:**
   - Complete 15s steal → confirm `unbankedCash`, 4-min cooldown, 10s Getaway Window, and `private_clue` sent **only** to Chor room (not Police).
   - Deposit at clue hub with correct PIN → confirm 20s timer moves cash to `totalCash`, increments `vaultPool`, adds `+1 Steal`.
5. **Parallel Timers & Atomic Double-Bust Race:**
   - Run Chor-1 (`steal`) and Chor-2 (`deposit`) simultaneously on `H4` → confirm both timers coexist in `H4.activeTimers`.
   - Fire two simultaneous `scan_hub` requests from `Police-A` and `Police-B` at `H4` via `Promise.all` → confirm **exactly ONE** Police duo receives the bust/cash and the other gets Vault Raid or 45s Freeze.
6. **Sacrificial Bait Penalty:**
   - Start a 15s steal with `unbankedCash === 0` (and `totalCash >= 100`), bust mid-steal → confirm `-₹100` penalty is applied.
7. **Tamper Report & Halftime:**
   - Submit `report_issue` on `H3` while a Chor squad has an active timer on `H3` → confirm `H3` flips to `offline`, clues reroute, and the active squad is **excluded** from suspect lookback (status stays `pending`).
   - Trigger `/halftime` → confirm `unbankedCash` zeroes out, roles swap, and cooldowns/freezes clear.
8. **Summary Report:** Output exact commands run, pass/fail per test, and the env vars needed for Railway deployment.
