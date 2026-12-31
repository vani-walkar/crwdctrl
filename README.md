# Chor-Police Duo

Chor-Police Duo is a mobile-first campus chase game for two-player squads. Chor squads steal cash and solve riddles to find their deposit hubs. Police squads bust Chors or raid vaults. A separate host creates the match, starts play, and reviews hub issues.

The React and Vite web app is a PWA. The TypeScript API uses Express, Socket.IO, and MongoDB to run the game, persist match state, and publish live updates.

## How to play

1. **Join a duo.** The host creates a room and shares its join code. Each teammate uses the same squad name. A standard match needs one host and at least two full duos.
2. **Scan together.** Both teammates scan the same hub QR within 10 seconds. All six hubs support steals, deposits, and raids according to the squad's role and the game state.
3. **Steal and deposit.** Chor squads complete a 15-second steal and receive a private numeric riddle. A correct answer from either teammate reveals the deposit hub to both. The server picks an active hub at least two hub numbers away from the steal hub. Both teammates scan there to start a 20-second deposit.
4. **Bust or raid.** Police scans prioritize a bust at the hub. With no eligible bust, Police can raid an available vault for up to ₹400. A qualifying scan that yields neither outcome freezes the squad's scanner for 45 seconds.
5. **Swap roles at halftime.** Matches run for two 35-minute halves. Banked scores carry over when roles swap. The final leaderboard ranks squads by banked cash.

## Run locally

You need Node.js **22.12 or newer**, npm, and access to MongoDB Atlas or a running local MongoDB replica set. The API uses MongoDB transactions.

From the repository root, install the dependencies.

```sh
npm ci
npm ci --prefix server
npm ci --prefix chor-police-web
```

Copy [`server/.env.example`](server/.env.example) to `server/.env` and set `MONGODB_URI`. For example, if your local replica set is named `duoWeb` and listens on port `37028`, use these settings.

```dotenv
MONGODB_URI=mongodb://127.0.0.1:37028/chorpolice?replicaSet=duoWeb
DEV_BYPASS_AUTH=true
DEV_SKIP_QUORUM=false
```

For Atlas, use your connection string with the game database name in the path. Keep credentials in `server/.env`, which Git ignores.

```sh
npm run dev
```

The dev command builds and starts the API, checks its health, and starts Vite. Open [Host controls](http://localhost:5173/host) to create a room. The API health endpoint is [http://127.0.0.1:4000/health](http://127.0.0.1:4000/health). In Windows PowerShell, `npm.cmd` works in place of `npm`.

For a desktop rehearsal, use **Open player lobby in a new tab** to join four test players as two duos. Use the **H1–H6** scan buttons on the Play page to run through gameplay without a camera.

<details>
<summary>Start a local MongoDB replica set</summary>

With `mongod` and `mongosh` installed, create an empty data directory outside the repository. Start MongoDB in one terminal with that directory as its data path.

```sh
mongod --dbpath "<existing-data-directory>" --bind_ip 127.0.0.1 --port 37028 --replSet duoWeb
```

Connect from another terminal.

```sh
mongosh "mongodb://127.0.0.1:37028/"
```

Run this once in the MongoDB shell. Use the local connection string above once the node becomes primary.

```javascript
rs.initiate({ _id: 'duoWeb', members: [{ _id: 0, host: '127.0.0.1:37028' }] })
```

</details>

## Tests

With the local replica set running, build and run the API and browser suites from the repository root.

```sh
npm run build
npm --prefix server run test:duo
npx playwright install chromium
npm run test:browser
```

Both suites default to the loopback replica set shown above. Set `DUO_TEST_MONGODB_URI` to a different loopback URI if needed. Each suite starts its own API with a temporary database. The browser suite runs a host and two duos and uses a simulated camera.

## Campus setup and deployment

- Set `CAMPUS_HUBS_JSON` to configure the real names, zones, and coordinates of H1–H6. Download the [printable hub signs](server/campus-hub-signs.html), open the file in a browser, and print one page per hub.
- Rehearse on phones with the physical signs. Use HTTPS for the camera and GPS checks. The QR code identifies the hub, and GPS shows player position on the campus map.
- For a hosted match, see the [Railway and Vercel deployment guide](server/README.md#railway-and-vercel) for MongoDB Atlas, Firebase Anonymous Authentication, and service configuration.

## Repository layout

| Directory | Purpose |
| --- | --- |
| [`server/`](server/) | Duo API, game engine, persistence, and integration tests. See [the API guide](server/README.md). |
| [`chor-police-web/`](chor-police-web/) | React web app and PWA for hosts and players. |
| [`chor-police-api/`](chor-police-api/) | Earlier single-player-per-squad API. See [its setup guide](chor-police-api/README.md). |
