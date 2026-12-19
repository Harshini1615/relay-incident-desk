# Relay · Incident recovery for bus booking

**When a booking system breaks, which repair helps passengers first?**

Relay is a MERN application for practising incident response. An engineer can trace a service outage to passenger actions, compare repairs, and hand over an incident with a timeline of verified changes. Relay uses fictional incidents and traffic estimates. The hosted simulator gives each visitor a separate practice session.

![Relay shows seat inventory and the delivery queue down. Restoring inventory would reduce blocked attempts from 300 to 80 per hour.](docs/incident.jpg)

[Open the live demo](https://portfolio-harshinii.vercel.app/relay/) · [Run locally](#run-the-demo) · [Verification](#verification) · [Code0 activity log](#ai-development-experience)

## Why I chose this problem

While working on a bus management project, I kept coming back to a passenger who has paid but still has no ticket. Has booking failed, or is delivery the only step that's blocked? The answer changes what the team should check first.

My Azure training introduced me to service monitoring. During my data analysis internship, I practised explaining the same numbers to different audiences. In Relay, an engineer can see which dependency failed, while a passenger gets a plain-language update about what they can still do.

## Hosted practice sessions

The public client uses React and sends requests to a Node.js function running the same Express routes and incident rules as the local app. The hosted endpoint accepts only same-origin requests with the demo header. A random, HTTP-only cookie identifies one browser session. Only its digest is used as a MongoDB document ID. Each workspace stores its incidents, retry keys and a revision for conditional writes. Resetting a workspace leaves other visitors' data alone.

Use fictional names and notes. Demo edits last at most two hours and may disappear sooner if the instance changes or restarts. Sessions have limits on requests, incident count and writes. This is a training exercise with anonymous access, not an operations system for real passenger data.

The portfolio build pins a Relay commit, runs `npm ci` and invokes `node deploy/build.mjs` on Linux. It publishes only `site/relay` as static assets and uses `runtime/relay.cjs` in the server function. The default build verifies the official MongoDB Community archive and packages the server outside the web root. The process listens only on loopback. For a shared database across instances, configure `RELAY_MONGODB_URI` in the hosting environment at build and runtime with access to the dedicated `relay_demo` database. Keep connection strings out of the repository.

## Run the demo

Use Node.js 24 and npm. From the directory containing `package.json`, run

```sh
npm ci
npm run demo
```

Open [Relay at 127.0.0.1:3000](http://127.0.0.1:3000). The first run downloads MongoDB 7.0.24 for your platform. Express serves the built React app and the API together. The demo starts a temporary database, so you can refresh the browser and keep working. Press Ctrl+C to stop. The next demo starts with the original scenarios.

On Windows, use `npm.cmd` in place of `npm` if PowerShell blocks `npm.ps1`. The message `.env not found. Continuing without it.` is expected in demo mode.

## Try it in a minute

1. Open **INC-1042**. Select **Book a seat** on the impact map. Seat inventory is unavailable, while payments and the ticket store are working.
2. Leave **Seat inventory** selected in the planner and switch to **Preview**. Bookings and cancellations recover. [The preview shows why delivery is still blocked](docs/preview.jpg).
3. Open **Status update**. Compare **Passengers** and **Engineering**. Both describe the saved incident. A preview alone never changes a status message.
4. Select both failed services, choose **Review recovery**, record what you checked in the simulation and confirm. Once all services are available, the incident moves to **Monitoring**. Use **Log update** to record a final check and select **Resolved**.
5. Open **INC-1041** from **Incidents**. Try restoring just one service. Both payments and seat inventory must work before passengers can book or cancel.

To create your own exercise, choose **New incident**, enter an owner and symptoms, and select the unavailable services. Use **Log update** to hand off an incident or report a regression. Search by title, owner or ID to find it again.

## How the recovery planner works

| Passenger action | Required services | Simulated attempts per hour |
| --- | --- | ---: |
| Find a bus | Route search | 420 |
| Book a seat | Seat inventory, payments, ticket store | 180 |
| Cancel a ticket | Seat inventory, payments, ticket store | 40 |
| Receive a ticket | Ticket store, delivery queue | 80 |

In [the shared model](shared/model.js), `impact()` checks each passenger action once. If one or more required services are down, the action contributes its rate once. `plan()` repeats the calculation after removing the proposed repairs. It favours the smallest group of repairs that restores an action, then the largest reduction in blocked attempts.

**How much does fixing the queue help?** In both examples, 180 bookings, 40 cancellations and 80 deliveries are blocked each hour.

| Failed services | Blocked before | Blocked after restoring only the delivery queue | Why |
| --- | ---: | ---: | --- |
| Seat inventory and delivery queue | 300 | 220 | The ticket store is available, so delivery can resume. |
| Ticket store and delivery queue | 300 | 300 | Delivery still needs the ticket store. |

For INC-1042, restoring seat inventory first recovers **220 attempts per hour** (73%), leaving 80 blocked. These estimates count attempts. One passenger can make several attempts, and actual repair times are unknown.

## Architecture

| Layer | Responsibility |
| --- | --- |
| React and Vite | [Screens](client/main.jsx), [impact map](client/Impact.jsx), [forms](client/Dialogs.jsx) and [HTTP requests](client/api.js). Preview selections stay in the browser. |
| Shared JavaScript | [Model](shared/model.js) defines dependencies, impact, repair suggestions and audience-specific messages. |
| Node.js and Express | [Routes](server/app.js) handle requests and errors. [Incident rules](server/incident.js) validate inputs and enforce phase transitions. |
| MongoDB | [Store](server/store.js) keeps the current state, version and timeline in one document per incident. [Sample data](server/samples.js) supplies three practice scenarios. |

### API and data integrity

| Method | Endpoint | Successful response |
| --- | --- | --- |
| GET | `/api/incidents` | 200 with incident summaries |
| GET | `/api/incidents/:id` | 200 with current state and history |
| POST | `/api/incidents` | 201 for a new incident or 200 for a matching retry |
| POST | `/api/incidents/:id/events` | 201 with the updated incident |

The create endpoint accepts a JSON body like this one.

```json
{
  "title": "Seat holds are timing out",
  "owner": "Asha Rao",
  "failures": ["seats", "pay"],
  "note": "Two test reservations failed during checkout."
}
```

**Retrying a create.** The form sends an `Idempotency-Key` header. MongoDB enforces uniqueness for keyed requests. When a response is lost, repeating the original request with the same key returns the same ID and the current incident, including any later updates. Reusing the key for different details returns 409. A different key starts an independent incident. Clients that omit the header create a new incident on each request.

**Editing at the same time.** An update includes the owner, note, full failure list, phase and current version. MongoDB matches the incident ID and expected version in one write, appends the event and advances the version. If another responder saved first, the second request receives 409 and must reload. Resolved incidents are read-only.

The API returns JSON errors. Invalid fields return 400, unknown incidents return 404, oversized requests return 413 and unsupported content types return 415. A storage failure can return 503.

## Verification

The original local suite contains 22 checks. The hosted demo adds a session isolation test.

| Command | Result | Coverage |
| --- | --- | --- |
| `npm test` | 10 passed | [Model tests](test/model.test.js) cover all 32 failure sets, repair combinations, message privacy, validation and phase transitions. |
| `npm run test:db` | 13 tests | [Integration tests](test/mongo.integration.js) use HTTP and a separate temporary MongoDB instance. They cover persistence, conflicting edits, invalid requests seven creation scenarios, session isolation and resets. |
| `npm run build` | Passed | Vite produced the production client bundle. |

[GitHub Actions](.github/workflows/test.yml) runs these checks on pushes and pull requests. To check a stale edit manually, open the same active incident in two tabs. Save an update in one tab, then submit the older form. The second tab should offer a reload, and the first note should remain in the timeline.

## AI development experience

I used [Code0 in VS Code](https://marketplace.visualstudio.com/items?itemName=frigga.code0) for the four activities below. ChatGPT also helped with the project idea, implementation, debugging, test design and documentation.

### 1. Explain the suggested repair

I asked Code0 to trace `impact()` and `plan()`. I checked the estimate on INC-1042 in the running app. Restoring seat inventory in the preview reduced the estimate from 300 to 80. After I recorded both services as recovered, the map showed zero blocked actions. I moved the incident through Monitoring to Resolved and checked the timeline.

### 2. Test an action with two blockers

Code0 helped write a regression test for a failed ticket store and delivery queue. I checked the Git diff and ran the model suite. It grew from nine passing tests to ten. The new test shows that fixing only the queue leaves all 300 attempts blocked. Fixing only the store leaves 80, and fixing both leaves zero.

### 3. Review concurrent updates and error handling

Code0 traced the version check from Express to the conditional MongoDB write. I ran the original five database tests, including the case where two responders submit the same version. One update succeeds and the other conflicts. The review also identified a separate risk during creation. If a save succeeds and its response disappears, a retry could create a second incident.

### 4. Make incident creation safe to retry

Code0 helped add the request key, MongoDB uniqueness check, form behaviour and seven integration tests. I paused a write when the preview showed React code for a database test file and requested a test-only draft. I ran both suites and the build. The lost-response test confirmed that the incident already existed before the retry. The retry returned that same incident, and the database still held one record.

## Limits and troubleshooting

- The form keeps the latest submission key while it stays open. Closing the form or submitting different details can lose the original key. Check the incident list before starting over after an uncertain save.
- Relay simulates full service outages using fixed rates. The local development server has no sign-in or visitor isolation. Keep it on localhost. The hosted demo uses separate temporary sessions. Neither mode performs monitoring or repairs on live systems.
- Incident history grows inside a single document. A larger deployment would need retention rules, pagination and access controls. Refresh to see other responders' changes.
- For **persistent data**, run MongoDB locally at `mongodb://127.0.0.1:27017/relay` or copy `.env.example` to `.env` and set `MONGODB_URI` to a dedicated database. Run `npm run build` followed by `npm start`. Use `npm run dev` for development. Keep credentials out of Git.
- If the initial MongoDB download fails, use an existing server in persistent mode. For isolated tests, point `MONGOMS_SYSTEM_BINARY` to a compatible local MongoDB binary. Check the Node version and set `PORT` if port 3000 is busy.
