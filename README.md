# Relay

**When two services fail, which repair will let passengers book again?**

Relay is a local incident-response simulator for a bus-booking platform. It connects failed services to passenger actions, estimates the effect of a proposed repair, and keeps a record of what responders actually verified.

![An incident affecting three passenger actions, with a proposed inventory repair reducing the estimate from 300 to 80 per hour](docs/incident.jpg)

## Why this problem

A bus-booking project made me think about what happens after a passenger pays but their ticket never arrives. An engineer sees a stalled delivery queue. A passenger wants to know whether the booking is safe. My Azure training introduced me to monitoring, and my data analysis internship taught me to explain the same numbers to different audiences. Relay brings these ideas together in a small exercise an on-call team could use to practise prioritisation and handoffs.

All names, incidents and rates in the demo are fictional. There is no access to a live booking system or cloud account.

## Run in two commands

Use Node.js 24 with npm. Run these commands in the folder containing `package.json`.

```sh
npm ci
npm run demo
```

Open [Relay on your computer](http://127.0.0.1:3000). The first launch downloads a MongoDB 7.0.24 binary for your platform. Allow time for this download. The demo builds React, starts an isolated MongoDB process and serves the interface and API through Express. Refreshing keeps your work. Stopping with Ctrl+C and restarting the demo restores the original scenarios.

### Keep data across restarts

Start a local MongoDB service or prepare a dedicated MongoDB database. The default is `mongodb://127.0.0.1:27017/relay`. To change it, copy `.env.example` to `.env` and set `MONGODB_URI` with a database name. Keep credentials out of Git. Sample records are inserted only if their IDs are missing.

```sh
npm run build
npm start
```

For source edits, use `npm run dev` with the same database, then refresh the browser after changes. The demo always uses its own temporary database.

## One-minute walkthrough

1. **Trace the issue.** Open INC-1042 and select **Book a seat**. Seat inventory blocks bookings and cancellations. The delivery queue blocks existing tickets from being sent. Search remains available.
2. **Try a repair.** Inventory is suggested first. Switch the map to **Preview**. The estimate falls from 300 to 80 blocked actions per hour. Select **Receive a ticket** to see why it is still unavailable.
3. **Check the message.** Open **Status update** and switch between **Passengers** and **Engineering**. Both use the last saved state. A simulation never announces a recovery.
4. **Record evidence.** Close the message. Use **Review recovery**, enter a test result, and confirm. After restoring the remaining service, the incident moves to Monitoring. Use **Log update** to record a final check and select Resolved.
5. **Try a counterexample.** Open INC-1041 from **Incidents**. Deselect either repair. The other service still blocks the same 220 actions. Fixing just one restores none.

[See the preview with the remaining dependency highlighted](docs/preview.jpg)

Use **New incident** to create a scenario, assign an owner and record symptoms. Use **Log update** for a handoff, a new failure or a regression while monitoring. Search the incident list by title, owner or ID. Resolved incidents are read-only.

## How the estimate works

| Passenger action | Required services | Sample attempts per hour |
| --- | --- | ---: |
| Find a bus | Route search | 420 |
| Book a seat | Seat inventory, payments, ticket store | 180 |
| Cancel a ticket | Seat inventory, payments, ticket store | 40 |
| Receive a ticket | Ticket store, delivery queue | 80 |

Each row is an independent operation. A passenger who already chose a route can attempt a booking without searching again. Delivery may concern a ticket issued earlier.

For each action, intersect the required services with the failed services. If any remain, count that action's rate once. Repeat after removing the proposed repairs. The difference is the projected recovery.

In INC-1042, 180 bookings + 40 cancellations + 80 deliveries = **300** blocked attempts per hour. Restoring inventory leaves 80, a reduction of 220 ÷ 300 ≈ **73%**. These are illustrative action attempts. A single passenger can make multiple attempts.

To suggest a next step, the planner considers the missing services for each blocked action. It favours the smallest group that restores anything and breaks ties by total restored volume. This also finds useful joint repairs when every single repair has zero effect. An engineer still needs to check repair duration, safety and cost.

## Architecture

| Area | Implementation and responsibility |
| --- | --- |
| React and Vite | [Main screen](client/main.jsx), [map and planner](client/Impact.jsx), [forms and status updates](client/Dialogs.jsx). Preview selections stay in React state. |
| Business logic | [Shared model](shared/model.js) contains dependencies, rates, impact calculations, ranking and the two message formats. |
| Node.js and Express | [API routes](server/app.js) handle JSON and HTTP errors. [Incident rules](server/incident.js) validate fields and state changes. |
| MongoDB | [Store](server/store.js) uses the official driver, a unique ID index and an updated-time index. Each incident stores current fields, a version and an ordered array of events. |
| Entry point | [Server](server/index.js) serves the API and built client on one origin. [Sample data](server/samples.js) supplies three repeatable exercises. |

A single update uses the incident ID and expected version in MongoDB's write filter. It changes the current state, appends an event and increments the version together. If another responder already saved a change, the API returns 409 so the second person can reload. The frontend never supplies an impact total, timestamp or event history.

### HTTP API

| Method | Path | Success |
| --- | --- | --- |
| GET | `/api/incidents` | 200 with summaries, newest change first |
| GET | `/api/incidents/:id` | 200 with the current version and event history |
| POST | `/api/incidents` | 201 with the new incident |
| POST | `/api/incidents/:id/events` | 201 with the updated incident |

Create an incident with this JSON body.

```json
{
  "title": "Seat holds are timing out",
  "owner": "Asha Rao",
  "failures": ["seats", "pay"],
  "note": "Two test reservations failed during checkout."
}
```

For a follow-up, omit `title`, include the current numeric `version` and a `phase`, and send the full list of services still down. Valid service IDs are `search`, `seats`, `pay`, `store` and `queue`. Investigating and Mitigating need a failure. Monitoring requires no failures. Only a monitored incident can be resolved.

An error returns JSON with an `error` string. Common responses include 400 for invalid input, 404 for an unknown record, 409 for stale or closed records, 413 for an oversized body, 415 for an unsupported media type and 503 for a storage failure.

## Verification

```sh
npm test
npm run test:db
npm run build
```

The unit suite checks the calculations across all 32 failure sets and their 243 possible failure/repair pairs, message separation, validation and state transitions. The integration suite starts a separate real MongoDB process and sends HTTP requests to Express. It checks persistence, invalid inputs, partial recoveries, simultaneous edits and repeated startup. It never uses your configured database. [The CI workflow](.github/workflows/test.yml) runs both suites and a production build.

For manual testing, run the walkthrough above, then open an incident in two tabs. Save an update in one and try to save from the older tab. Check that the older tab offers to reload and the first note is preserved.

## Limits and troubleshooting

- This is a local training tool. It has no authentication, tenant isolation, alert ingestion or live repair capability. Keep the server on localhost and use fictional data.
- Rates and dependencies are fixed in the shared model. All failures are treated as complete outages. There is no prediction of unique passengers, lost revenue or repair time.
- A record stores its events in one document and the list is unpaginated. Larger deployments would need retention limits, pagination, access controls and a live event feed. Use the refresh button to see other responders' changes.
- If the initial binary download is unavailable or the platform is unsupported, use persistent mode with an existing MongoDB instance. For tests, a compatible local binary can be supplied through `MONGOMS_SYSTEM_BINARY`.
- If the server cannot start, check your Node version, database connection and port. Set `PORT` in `.env` if port 3000 is busy. If clipboard access is blocked, select the status text and copy it manually.

## AI development experience

ChatGPT assisted with project planning, implementation, test design and documentation. The project includes reproducible checks for its calculations, API and storage behaviour.

### Code0 activity log

No Code0 sessions are recorded in this copy.
