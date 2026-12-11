# IncidentIQ

Production Incident Investigation and Correlation Platform (MERN).

IncidentIQ ingests application telemetry, normalizes and fingerprints events, correlates related failures into unified incidents without LLM guessing, constructs investigation timelines, and ranks probable root causes using deterministic rules backed by verifiable evidence.

- **Live application:** https://incident-iq-wine.vercel.app/
- **Backend health:** https://incidentiq-api-zkfj.onrender.com/api/health
- **Source code:** https://github.com/Ashutoshh-Sharma/IncidentIQ
- **Technical specification:** [PROJECT_SPEC.md](./PROJECT_SPEC.md)

---

## Architecture Overview

IncidentIQ uses two core MongoDB collections (`Incident` and `Event`) paired with modular, unit-tested Express services and a React + Vite frontend workbench.

1. **Validation & Normalization (`server/src/validators`, `eventNormalizer.js`)**
   - Validates single and batch event payloads (`1..200` items) with Zod and enforces JSON payload and attribute size bounds.
   - Normalizes fields, masks variable tokens (UUIDs, IPs, hex IDs, numbers) into a deterministic 16-character SHA-256 `fingerprint`, assigns a `causalRole`, namespaces `traceId` / `correlationKey` by environment, and extracts `simulationRunId`.

2. **Deterministic Correlation (`correlationService.js`, `eventIngestionService.js`)**
   - Enforces `(source, externalEventId)` idempotency and runs strict priority matching across active incidents in the same `environment` and `simulationRunId` scope during automatic correlation.
   - Correlation tiers:
     - **Tier 0:** 2-minute repeat-noise deduplication (`occurrenceCount` increment for `error` / `metric_anomaly`).
     - **Tier 1:** ±30-minute namespaced `traceId` / `correlationKey` match.
     - **Tier 2:** ±10-minute same-service temporal match.
     - **Tier 3:** ±10-minute direct upstream/downstream topology match (`topology.js`).
   - Uses a deterministic total-order comparator without auto-merging active incidents or attaching to `resolved` incidents.
   - Links eligible preceding `trigger_candidate` events (`incidentId: null`) within 15 minutes of a new incident using a conditional `Event.updateMany` followed by incident aggregate recalculation. These multi-document writes are not wrapped in a MongoDB transaction.

3. **Deterministic Root-Cause Engine (`rootCauseEngine.js`, `incidentService.js`)**
   - Evaluates five deterministic rules: `BAD_DEPLOYMENT`, `DB_POOL_EXHAUSTION`, `DOWNSTREAM_DEPENDENCY_OUTAGE`, `CACHE_FAILURE_OR_STAMPEDE`, and `TRAFFIC_SURGE_RATE_LIMIT`.
   - Enforces the Independence Gate (`>= 2` unique fingerprints across `>= 2` distinct causal roles or services) so repeated occurrences cannot inflate confidence.
   - Never auto-confirms a root cause. A probable hypothesis requires explicit human confirmation, and invalid confirmations are rejected with HTTP `422`.
   - Locks confirmed root causes across subsequent events while flagging competing evidence.

4. **Scenario Simulator (`simulationService.js`)**
   - Runs five built-in synthetic failure scenarios through the live `/api/events/batch` ingestion pipeline.
   - Isolates each run using `simulationRunId` and supports resetting simulator data without affecting external non-simulator records.

5. **Investigation Workbench UI (`client/`)**
   - Built with React, Vite, Tailwind CSS, React Router, Axios, Lucide icons, and Recharts.
   - Includes five views: **Overview** (`/`), **Incidents** (`/incidents`), **Incident Investigation Workspace** (`/incidents/:id`), **Events Explorer** (`/events`), and **Scenario Simulator** (`/simulator`).

---

## Screenshots

The following screenshots document the Code0-assisted review and testing activities. Keep the image files in the repository's `screenshots/` directory with these exact names.

| Activity | Screenshot |
|---|---|
| Task 1: Backend event ingestion and correlation flow review | ![Code0 Task 1](./screenshots/code0-task1.png) |
| Task 2: Request guard and race-condition test coverage review | ![Code0 Task 2](./screenshots/code0-task2.png) |
| Task 3: Environment configuration and setup documentation audit | ![Code0 Task 3](./screenshots/code0-task3.png) |
| Task 4: Latest-request rejection regression test | ![Code0 Task 4](./screenshots/code0-task4.png) |

---

## Monorepo Structure

```text
IncidentIQ/
├── client/                     # React + Vite + Tailwind CSS workbench
│   ├── src/
│   │   ├── api/                # Centralized Axios API client
│   │   ├── components/         # Sidebar shell, badges, error banner, dialogs, charts
│   │   ├── pages/              # Dashboard, incident detail, events, simulator
│   │   ├── utils/               # Formatting and request race-guard helpers
│   │   ├── App.jsx              # Router configuration and error boundary
│   │   └── main.jsx
│   ├── client-tests/            # Node test runner unit/regression tests
│   ├── .env.example
│   ├── package.json
│   └── vite.config.js
├── server/                     # Node.js + Express + Mongoose backend
│   ├── src/
│   │   ├── config/              # Env validation, MongoDB connection, service topology
│   │   ├── controllers/         # Express route handlers
│   │   ├── middleware/          # Request ID, Zod validation, centralized error handler
│   │   ├── models/              # Incident and Event Mongoose schemas and indexes
│   │   ├── routes/              # API routes
│   │   ├── services/            # Normalizer, ingestion, correlation, RCA, query, simulator
│   │   ├── validators/           # Zod schemas for payloads, queries, and pagination
│   │   ├── app.js                # Express app factory
│   │   └── server.js             # Server startup and graceful shutdown
│   └── tests/                   # Jest + Supertest + mongodb-memory-server suites
├── .env.example                 # Backend environment template
├── PROJECT_SPEC.md
└── package.json                 # Root monorepo helper scripts
```

---

## Prerequisites

- **Node.js** `>= 20` (tested with `v22.17.1`)
- **npm** `>= 10`
- **MongoDB** `>= 6.0` (local `mongod` or MongoDB Atlas URI), or use the development-only in-memory database fallback described below.
- Automated backend tests use `mongodb-memory-server` and do not require an external database.

## Setup Instructions

### 1. Install Dependencies

Run these commands from the repository root:

```bash
npm run install:server
npm run install:client
```

Equivalent commands:

```bash
npm --prefix server install
npm --prefix client install
```

### 2. Configure Backend Environment

Copy the root environment template:

```bash
cp .env.example .env
```

The backend loads `server/.env` first and then the repository root `.env`, without overriding variables already present in `process.env`.

**Required for the normal database-backed setup:**

- `MONGODB_URI`: MongoDB connection string beginning with `mongodb://` or `mongodb+srv://`.

**Optional variables and defaults:**

| Variable | Purpose | Default |
|---|---|---|
| `NODE_ENV` | `development`, `test`, or `production` | `development` |
| `PORT` | Backend HTTP port (`1–65535`) | `5000` |
| `USE_IN_MEMORY_DB` | Development-only in-memory MongoDB fallback | `false` |
| `CORS_ORIGIN` | Allowed frontend origin | `http://localhost:5173` |
| `JSON_BODY_LIMIT` | Express JSON request body limit | `1mb` |

To run locally without installing MongoDB, set the following in `.env`:

```env
NODE_ENV=development
USE_IN_MEMORY_DB=true
```

The in-memory database is development-only, is disallowed in production, and does not persist data across server restarts.

### 3. Configure Frontend Environment (Optional)

The frontend defaults to `/api`, which uses the Vite development proxy to reach `http://localhost:5000`.

If you need a different API base URL, copy the client template:

```bash
cp client/.env.example client/.env
```

Then set:

```env
VITE_API_BASE_URL=http://localhost:5000/api
```

For a deployed frontend, set `VITE_API_BASE_URL` to the deployed backend API base URL, including `/api`.

### 4. Run the Application

Open two terminals from the repository root.

**Terminal 1: Backend**

```bash
npm run dev
```

The backend starts at `http://localhost:5000`.

Check its health:

```bash
curl http://localhost:5000/api/health
```

A ready backend returns HTTP `200` with a connected database status. It returns HTTP `503` if the database is disconnected.

**Terminal 2: Frontend**

```bash
npm run dev:client
```

The frontend starts at `http://localhost:5173`.

### 5. Production Build

```bash
npm start
npm run build:client
```

`npm start` starts the backend. `npm run build:client` creates the frontend production bundle in `client/dist/`.

---

## Running Tests

### Backend Tests

Run the Jest + Supertest unit and integration suites:

```bash
npm test
```

The documented test run contains **10 suites and 103 tests** and uses `mongodb-memory-server`.

### Frontend Tests

Run the Node.js built-in test runner:

```bash
npm --prefix client test
```

The documented frontend test run contains **6 tests**, including utility and request race-guard regression tests.

### Targeted Request Guard Regression Test

```bash
node --test client/client-tests/incidentDetailRace.test.js
```

The Code0-assisted latest-request rejection regression test was run successfully: **5 passed, 0 failed**.

---

## Code0-Assisted Development

Code0 was used as a development and code-review assistant for selected investigation, documentation, and regression-testing tasks. Its findings were checked against the project implementation and test output before being included.

### Task 1: Backend Event Ingestion and Correlation Review

- **Prompt focus:** Trace an incoming event from `POST /api/events` through routing, validation, normalization, `correlationService`, and MongoDB persistence. Identify edge cases using actual file references.
- **Code0 contribution:** Explained the request lifecycle and identified implementation risks, including explicit incident attachment without an environment match, replay lookup ordering, and partial writes without multi-document transactions.
- **Verification:** Reviewed the referenced implementation and confirmed that this was a read-only audit. No application files were changed during this task.

### Task 2: Request Guard and Race-Condition Test Review

- **Prompt focus:** Compare `client/src/utils/requestGuard.js` with `client/client-tests/incidentDetailRace.test.js` and identify missing edge-case coverage.
- **Code0 contribution:** Mapped existing stale-request and unmount coverage, then identified missing cases such as rejection of the latest request and failures in one part of the parallel workspace load.
- **Verification:** Reviewed the existing test cases and selected latest-request rejection as a focused regression-test addition.

### Task 3: Environment Configuration Audit

- **Prompt focus:** Compare `server/src/config/env.js`, `.env.example`, and `README.md` to find missing environment variables or local setup instructions. Do not expose environment values or modify files during the audit.
- **Code0 contribution:** Identified documentation points to verify, including the in-memory development fallback, optional environment variables, and frontend setup guidance.
- **Verification:** Compared the configuration definitions, environment template, and package scripts. No real environment values or secrets were included in the documentation.

### Task 4: Latest-Request Rejection Regression Test

- **Prompt focus:** Add a test to `client/client-tests/incidentDetailRace.test.js` for the case where the current/latest workspace request rejects. Verify that `onError` runs, the function returns `false`, and `onFinish` runs to clear loading. Do not modify `requestGuard.js` or other application code.
- **Code0 contribution:** Added a focused regression test following the existing test style.
- **Verification:** Ran `node --test client/client-tests/incidentDetailRace.test.js`. Result: **5 passed, 0 failed**.
- **Change scope:** Only `incidentDetailRace.test.js` was changed for this task. Application code was not modified.

---

## Known Limitations and Engineering Considerations

- **Multi-document writes are not transactional.** Incident creation, event creation, aggregate updates, and root-cause analysis occur as separate operations. A failure between operations can leave partial state or produce an error after an earlier write has succeeded.
- **Explicit incident attachment does not currently enforce environment equality.** The explicit-incident resolution path checks incident existence, active status, and simulation-run compatibility, but does not verify that the incoming event and target incident share the same environment.
- **Idempotency depends on the caller-supplied external event ID.** Requests without `externalEventId` do not receive the same source-scoped replay protection.
- **The frontend production bundle has a size warning.** The production build completed, but the generated JavaScript bundle was reported as larger than the bundler's recommended chunk size. Code splitting may improve initial load performance.
- **The simulator uses synthetic events.** Its incidents and event records are test data for demonstrating correlation and investigation workflows, not evidence of actual production outages.

These are documented implementation considerations, not claims that the deployed application is currently failing.

---

## Verification Summary

The following checks were completed during the project QA process:

| Area | Recorded result |
|---|---|
| Backend automated tests | 10 suites, 103 tests passed |
| Frontend automated tests | 6 tests passed |
| Targeted incident detail race test | 5 tests passed, 0 failed after adding the latest-request rejection case |
| Frontend production build | Passed with a bundle-size warning |
| Backend health endpoint | HTTP 200; database connected |
| Scenario simulator | Five synthetic scenarios executed |
| Dashboard and Events Explorer | Verified against the simulated incident records |
| Incident investigation workflow | Notes, status transitions, and root-cause confirmation verified |

---

## Further Technical Documentation

- [PROJECT_SPEC.md](./PROJECT_SPEC.md) — technical specification, data model, scoring rules, and API contracts.
- [QA_TEST_REPORT.md](./QA_TEST_REPORT.md) — project QA test report.
- [COMPREHENSIVE_QA_REPORT.md](./COMPREHENSIVE_QA_REPORT.md) — comprehensive QA findings.
- [DEPENDENCY_SECURITY_REVIEW.md](./DEPENDENCY_SECURITY_REVIEW.md) — dependency and security review.
