# Chor-Police Duo API

Run `npm ci` and `npm run build` in `server/`. Copy `.env.example` to `.env`, set `MONGODB_URI` to a MongoDB Atlas database or a local replica set, and run `npm start`. `GET /health` defaults to `http://127.0.0.1:4000/health`. Match creation and lobby updates use transactions and require a replica set or sharded deployment.

With `DEV_BYPASS_AUTH=true`, pass a different `x-dev-user-id` on REST requests for each host or player and the same identity as `auth.devUserId` on Socket.IO. In production, set `NODE_ENV=production`, use the deployed HTTPS `CLIENT_ORIGIN`, supply the Firebase service account variables, and send Firebase ID tokens as a REST bearer token or Socket.IO `auth.token`.

## Connect the web app

For local development, install dependencies with `npm ci --prefix server` and `npm ci --prefix chor-police-web`. Set `MONGODB_URI` and `DEV_BYPASS_AUTH=true` in `server/.env`, then run `npm run dev` from the repository root. It builds and starts the API, waits for `/health`, and starts Vite. Open `http://localhost:5173/host`. Stop both processes with Ctrl+C. To run beside an existing instance, set `PORT` for the API and `DEV_WEB_PORT` for Vite before running the command.

When running the processes separately, use the following settings.

Set `VITE_SOCKET_URL=http://127.0.0.1:4000` in `chor-police-web/.env.local`, start or restart Vite, and open `http://localhost:5173/host`. Set the server's `CLIENT_ORIGIN` to the exact web address, including the port. If `VITE_SOCKET_URL` is empty, the frontend uses the original API when `VITE_API_URL` is set and otherwise opens its local demo.

To start a match, join at least two squads with two players each. The host can enable a solo override for a squad when needed. The backend runs both halves, scores actions, and publishes final standings. Exiting the view closes the live connection and keeps the player's squad membership.

## Lobby flow

1. `POST /api/matches` creates a room with six hubs and returns `matchId` and `joinCode`.
2. Each player calls `POST /api/matches/:joinCode/join` with `{"displayName":"Player A","squadName":"Team One"}`. Teammates enter the same squad name, which is matched case-insensitively. A third player cannot join a full duo. The host has a separate identity.
3. The host and players call `GET /api/matches/:matchId/state` or emit `join_match` with `{ matchId }` to hydrate their view. Connected members receive `match_state` when a player joins. Opening the same match on a newer socket replaces the previous connection for that identity.

## Gameplay protocol

- `scan_hub` takes `{ hubId }`. For deposits, both teammates scan the revealed hub within the duo scan window. The acknowledgement includes `ok`, a message, and a result such as `waiting_for_teammate`, `steal_started`, `deposit_started`, `bust`, `raid`, or `freeze`.
- `solve_clue` takes `{ clueId, answer }`, where `answer` is a string of digits. A correct submission from either teammate reveals the deposit hub to their whole squad.
- `report_issue` takes `{ hubId, photo: { type, data } }`. `data` is base64-encoded JPEG, PNG, or WebP, up to 256 KiB. The authenticated host retrieves the photo from the report's `photoUrl`.
- All host writes use `POST /api/matches/:matchId/host/`. The endpoints are `start`, `halftime`, `reset-cooldowns`, `hubs/:hubId/reopen`, `squads/:squadId/solo-override` with `{ enabled }`, and `reports/:reportId/resolve` with `{ status: "approved" }` or `{ status: "rejected" }`.
- The server emits `match_state`, `hub_updated`, `squad_updated`, `private_clue`, `leaderboard_updated`, and `notification`. The owning Chor squad receives the same riddle for both teammates. The server sends the destination only after a correct answer. Photos are accessible only to the host.

Each of the six hubs has ten riddle templates. The API deals from the steal hub's shuffled set, with fresh numbers in each new round. MongoDB stores each hub's progress across matches and API restarts so a later clue never reuses a question. The API chooses randomly from active deposit hubs whose numbers differ from the steal hub by at least two. For example, H1 can lead to H3, H4, H5, or H6. A tamper reroute keeps the same distance rule and issues a fresh riddle. Reconnecting restores the current clue and its solved status.

The Play screen shows live countdowns for the teammate scan window, steal and deposit, getaway, squad cooldown, raid cooldown, repeat bust cooldown, freeze, riddle expiry, and Golden Surge. Pending report cards show the remaining verification window. The host also sees squad and hub action timers. Players see their own squad's exact action timers and cooldowns, and the public raid cooldown for each hub.

One qualifying police scan claims all eligible Chor squads at its hub as a single bust. A second qualifying police request can then raid the vault or incurs a freeze.

A tamper report takes the hub offline and cancels its in-progress steals and deposits. Cash already carried remains with its squad, and the server reroutes any deposit clue that pointed to the offline hub. Another squad can verify the pending report within 60 seconds using a fresh quorum for that report. Verification reopens the hub without a gameplay payout. A rejected or false report deducts 25% of the reporting squad's banked cash. An approved report keeps the hub offline and deducts 50% of the flagged squad's banked cash when there is a suspect.

After a physical repair, the host can reopen an offline hub from **Campus hubs** once its report has been reviewed. Reopening preserves the report decision and any penalty, and allows squads waiting for a deposit route to receive a new clue. The host view flags matches without a valid active hub pair. Report decisions close at full time, so final scores stay fixed.

## Campus configuration

Set `CAMPUS_HUBS_JSON` to a single-line JSON array containing one object for each ID from `H1` through `H6`. Each object requires `hubId`, `name`, `zone`, and `coordinates` with numeric `latitude` and `longitude`. Use the exact location of the physical QR sign. Optional settings are `status` (`active` or `offline`), `isReserve`, `golden`, and `vaultPool`. The configuration is copied into each new match when the host creates it. For local testing, a blank value seeds six generic hubs without coordinates.

Open [the six printable hub signs](campus-hub-signs.html) in a browser and print one page per hub. Place each sign at the location configured for its hub ID. The static QR codes identify hubs, and GPS displays player position on the map. Scans do not require GPS proximity.

## Railway and Vercel

Deploy the `server` directory to Railway with `npm ci`, `npm run build`, `npm start`, health check `/health`, and one replica for live socket delivery. Set these Railway variables. Railway supplies `PORT`.

| Variable | Value |
| --- | --- |
| `NODE_ENV` | `production` |
| `MONGODB_URI` | Atlas replica-set connection URI with the game database name |
| `CLIENT_ORIGIN` | The exact HTTPS Vercel origin |
| `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY` | Firebase Admin service account values |
| `GAME_PIN_SECRET` | Stable random secret of at least 32 characters |
| `CAMPUS_HUBS_JSON` | Real names, zones, GPS pins, and initial hub settings |
| `DEV_BYPASS_AUTH`, `DEV_SKIP_QUORUM` | `false` or omitted |

Deploy `chor-police-web` to Vercel with `VITE_SOCKET_URL` set to the Railway HTTPS origin. Add `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, and `VITE_FIREBASE_APP_ID`, and enable the Firebase Anonymous sign-in provider.

## Verification

Run `npm run build` at the repository root. To run the Duo checklist, start a local MongoDB replica set and set `DUO_TEST_MONGODB_URI` to its loopback URI, build the server, then run `npm --prefix server run test:duo`. The suite uses an isolated, temporary database and starts its own API instance. The browser app can be exercised separately on `http://localhost:5173/host`.

To run the browser gameplay test, install the root test dependency with `npm ci`, install the test browser with `npx playwright install chromium`, and run `npm run test:browser` from the root. You can set `DUO_TEST_BROWSER_CHANNEL=chrome` to use installed Google Chrome. The suite uses the same loopback replica-set setting as the API suite and starts its own API and Vite instances. It uses the development scan buttons and Chromium's simulated camera, so it runs without QR signs or phone hardware.
