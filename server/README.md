# Chor-Police Duo API

Run `npm ci` and `npm run build` in `server/`. Copy `.env.example` to `.env`, set `MONGODB_URI` to a MongoDB Atlas database or a local replica set, and run `npm start`. `GET /health` defaults to `http://127.0.0.1:4000/health`. Match creation and lobby updates use transactions and require a replica set or sharded deployment.

With `DEV_BYPASS_AUTH=true`, pass a different `x-dev-user-id` on REST requests for each host or player and the same identity as `auth.devUserId` on Socket.IO. In production, set `NODE_ENV=production`, use the deployed HTTPS `CLIENT_ORIGIN`, supply the Firebase service account variables, and send Firebase ID tokens as a REST bearer token or Socket.IO `auth.token`.

## Connect the web app

Set `VITE_SOCKET_URL=http://127.0.0.1:4000` in `chor-police-web/.env.local`, start or restart Vite, and open `http://localhost:5173/host`. Set the server's `CLIENT_ORIGIN` to the exact web address, including the port. Leave `VITE_SOCKET_URL` empty to use the original game API. In production set `VITE_SOCKET_URL` to the Duo API's HTTPS origin and configure the existing `VITE_FIREBASE_*` web variables.

The Duo web app supports creating rooms, joining a duo, restoring the room on refresh, following the roster live, and previewing configured campus pins as host. Exiting the view closes the live connection and retains the player's squad membership. Match start and gameplay require the Duo game engine.

## Lobby flow

1. `POST /api/matches` creates a room with six hubs and returns `matchId` and `joinCode`.
2. Each player calls `POST /api/matches/:joinCode/join` with `{"displayName":"Player A","squadName":"Team One"}`. Teammates enter the same squad name, which is matched case-insensitively. A third player cannot join a full duo. The host has a separate identity.
3. The host and players call `GET /api/matches/:matchId/state` or emit `join_match` with `{ matchId }` to hydrate their view. Connected members receive `match_state` when a player joins. Opening the same match on a newer socket replaces the previous connection for that identity.

## Campus configuration

Set `CAMPUS_HUBS_JSON` to a single-line JSON array containing one object for each ID from `H1` through `H6`. Each object requires `hubId`, `name`, `zone`, and `coordinates` with numeric `latitude` and `longitude`. Use the exact location of the physical QR sign. Optional settings are `status` (`active` or `offline`), `isReserve`, `golden`, and `vaultPool`. The configuration is copied into each new match when the host creates it. For local testing, a blank value seeds six generic hubs without coordinates.

Print `CHORPOLICE:H1` through `CHORPOLICE:H6` for the corresponding signs.
