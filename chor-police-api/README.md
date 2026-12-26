# Chor-Police Game API

Run the API and the Vite app in separate terminals with Node.js 22.12 or newer.

```sh
cd chor-police-api
npm ci
npm run dev
```

```sh
cd chor-police-web
npm ci
npm run dev
```

Open http://localhost:5173/host and create a room. Open the lobby in two other browser sessions, join with the displayed code and distinct squad names, then start the match as host. The local server defaults to http://127.0.0.1:3001, and GET /health checks that it is listening. Local development can use temporary browser identities and in-memory storage. Copy the relevant .env.example files to .env to use Firebase and MongoDB locally.

## Gameplay

The server assigns roles, awards cash and updates the leaderboard, tracks clues and hub cooldowns, and runs two 35-minute halves with a role swap. Hosts can start the second half early, clear cooldowns, and review tamper photos. Confirming a report puts the hub offline. Photos reach the host only, and each room can hold 24 photos of up to 256 KiB each.

This release uses one browser identity per squad. The same identity can rejoin a room after a disconnect or refresh. With MongoDB configured, rooms and match state survive restarts. An explicit leave removes a squad from a lobby. A squad that leaves after the start can return to its original slot. The host can return with the room code from the lobby. Keep the backend on one replica so each room has one writer and one live Socket.IO broadcaster.

Browser GPS powers the Leaflet map. Update the six placeholder hub coordinates in chor-police-web/src/components/CampusMap.tsx before a campus event and print QR codes containing CHORPOLICE:H1 through CHORPOLICE:H6. The server accepts the scanned hub ID and enforces match rules and cooldowns. A static QR alone cannot prove physical presence.

## Deployment

1. Register a Firebase web app and enable the Anonymous sign-in provider. Use that web configuration for the VITE_FIREBASE_* variables. The Firebase Admin service account JSON belongs in the Railway secret FIREBASE_SERVICE_ACCOUNT_JSON.
2. Create an Atlas database user with read/write access to the chor_police database (or the database selected by MONGODB_DB). Configure Atlas network access for the Railway service and set MONGODB_URI in Railway.
3. Create a Railway service from this repository with root directory /chor-police-api, start command npm start, health check /health, and one replica. Set NODE_ENV=production, HOST=0.0.0.0, and CLIENT_ORIGINS to the exact HTTPS Vercel origin. Railway supplies PORT. Generate a public HTTPS domain for the service.
4. Import the repo into Vercel with root directory chor-police-web and the Vite preset. Set VITE_API_URL to the Railway HTTPS URL and set the Firebase web variables before building. The included vercel.json serves the SPA on direct links such as /play and /host.
5. Check the Railway /health endpoint and verify an actual match with separate browsers on the Vercel URL, including reconnect and photo review. Mobile camera and GPS depend on HTTPS and device permissions.

## Socket.IO protocol

Send a current Firebase ID token in the Socket.IO auth object. The local loopback-only fallback accepts a per-session UUID as localId. Only one room can be active per connection.

| Event | Payload |
| --- | --- |
| room:create | None |
| room:join | code, name |
| room:resume | code |
| room:leave | None |
| room:start | None |
| game:scan | hubId |
| game:halftime | None |
| game:reset | None |
| issue:report | hubId, photo containing type and base64 data |
| issue:review | id, status of confirmed or dismissed |

Requests acknowledge with an ok boolean, an error on rejection, and sometimes a room snapshot or action message. The room:state broadcast is personalized to each member, including the member's own role and clue. Photos appear only in the host snapshot.
