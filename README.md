# IncidentIQ

Production Incident Investigation and Correlation Platform (MERN).

IncidentIQ ingests application telemetry, normalizes and fingerprints events, correlates related failures into unified incidents without LLM guessing, constructs investigation timelines, and ranks probable root causes using deterministic rules backed by verifiable evidence.

See [PROJECT_SPEC.md](./PROJECT_SPEC.md) for the full technical specification, schema constraints, scoring formulas, and API contracts.

---

## Architecture Overview

IncidentIQ uses **two core MongoDB collections** (`Incident` and `Event`) paired with modular, unit-tested Express services and a React + Vite frontend workbench:

1. **Validation & Normalization (`server/src/validators`, `eventNormalizer.js`):**
   - Validates single and batch event payloads (`1..200` items) with Zod and enforces JSON payload and attribute size bounds.
   - Normalizes fields, masks variable tokens (UUIDs, IPs, hex IDs, numbers) into a deterministic 16-char SHA-256 `fingerprint`, assigns a `causalRole`, namespaces `traceId` / `correlationKey` by environment, and extracts `simulationRunId`.
2. **Deterministic Correlation (`correlationService.js`, `eventIngestionService.js`):**
   - Enforces `(source, externalEventId)` idempotency and runs strict priority matching across active incidents in the same `environment` and `simulationRunId` scope during automatic correlation (explicit `incidentId` attachment checks active status and `simulationRunId` compatibility without verifying `environment`):
     - **Tier 0:** 2-minute repeat-noise deduplication (`occurrenceCount` increment for `error` / `metric_anomaly`).
     - **Tier 1:** ±30-minute namespaced `traceId` / `correlationKey` match.
     - **Tier 2:** ±10-minute same-service temporal match.
     - **Tier 3:** ±10-minute direct upstream/downstream topology match (`topology.js`).
   - Uses a deterministic total-order comparator without auto-merging active incidents or attaching to `resolved` incidents, and links unattached preceding `trigger_candidate` events (`incidentId: null`) within 15 minutes of a new incident using a conditional `Event.updateMany` on `incidentId: null` followed by incident aggregate recalculation (without multi-document MongoDB transactions).
3. **Deterministic Root-Cause Engine (`rootCauseEngine.js`, `incidentService.js`):**
   - Evaluates 5 deterministic rules (`BAD_DEPLOYMENT`, `DB_POOL_EXHAUSTION`, `DOWNSTREAM_DEPENDENCY_OUTAGE`, `CACHE_FAILURE_OR_STAMPEDE`, `TRAFFIC_SURGE_RATE_LIMIT`).
   - Enforces the Independence Gate (`>= 2` unique fingerprints across `>= 2` distinct causal roles or services) so repeated occurrences cannot inflate confidence, never auto-confirms (`probable` requires explicit human action and rejects invalid confirmations with HTTP `422`), and locks confirmed root causes across subsequent events while flagging competing evidence.
4. **Scenario Simulator (`simulationService.js`):**
   - Runs 5 built-in synthetic failure scenarios through the live `/api/events/batch` ingestion pipeline, isolated per run by `simulationRunId` and cleanly resettable without affecting external non-simulator records.
5. **Investigation Workbench UI (`client/`):**
   - Built with React, Vite, Tailwind CSS, React Router, Axios, Lucide icons, and Recharts across five views: **Overview** (`/`), **Incidents** (`/incidents`), **Incident Investigation Workspace** (`/incidents/:id`), **Events Explorer** (`/events`), and **Scenario Simulator** (`/simulator`).

---

## Monorepo Structure

```text
IncidentIQ/
├── client/                     # React + Vite + Tailwind CSS workbench
│   ├── src/
│   │   ├── api/                # Centralized Axios API client (VITE_API_BASE_URL)
│   │   ├── components/         # Sidebar shell, badges, error banner, confirm dialog, charts
│   │   ├── pages/              # DashboardPage, IncidentDetailPage, EventsPage, SimulatorPage
│   │   ├── utils/              # Formatting & race-condition request guard helpers
│   │   ├── App.jsx             # Router configuration & error boundary
│   │   └── main.jsx
│   ├── client-tests/           # Node test runner unit/regression tests
│   ├── .env.example
│   ├── package.json
│   └── vite.config.js          # Dev server (:5173) + /api proxy to :5000
├── server/                     # Node.js + Express + Mongoose backend
│   ├── src/
│   │   ├── config/             # Env validation, MongoDB connection, service topology
│   │   ├── controllers/        # Express route handlers
│   │   ├── middleware/         # Request ID, Zod validation, centralized error handler
│   │   ├── models/             # Incident & Event Mongoose schemas and indexes
│   │   ├── routes/             # /api/health, /api/events, /api/incidents, /api/simulations
│   │   ├── services/           # Normalizer, ingestion, correlation, RCA, query, simulator
│   │   ├── validators/         # Zod schemas for payloads, queries, and pagination bounds
│   │   ├── app.js              # Express app factory
│   │   └── server.js           # Server startup & graceful shutdown
│   └── tests/                  # Jest + Supertest + mongodb-memory-server test suites
├── .env.example                # Root backend environment template
├── PROJECT_SPEC.md
└── package.json                # Root monorepo helper scripts
```

---

## Prerequisites

- **Node.js** `>= 20` (tested on `v22.17.1`) and **npm** `>= 10`
- **MongoDB** `>= 6.0` (local `mongod` or MongoDB Atlas URI) **or** set `USE_IN_MEMORY_DB=true` in development (`NODE_ENV=development`) to automatically boot an ephemeral `mongodb-memory-server` instance without a local MongoDB service.
- Automated backend tests use `mongodb-memory-server` and require no external database.

---

## Setup Instructions

### 1. Install Dependencies

From the repository root:

```bash
npm run install:server
npm run install:client
```

*(Equivalent to `npm --prefix server install` and `npm --prefix client install`.)*

### 2. Configure Environment Variables

#### Backend Environment

`server/src/config/env.js` loads variables from `server/.env` first and then repository root `.env` (without overriding variables already set in `process.env`).

Copy the root template to `.env` (or `server/.env`):

```bash
cp .env.example .env
```

**Required (conditional):**
- `MONGODB_URI`: MongoDB connection string starting with `mongodb://` or `mongodb+srv://` (e.g. `mongodb://127.0.0.1:27017/incidentiq`). Required whenever `NODE_ENV` is not `"test"` **and** `USE_IN_MEMORY_DB` is not `"true"`.

**Optional (with defaults):**
- `NODE_ENV`: `development` | `test` | `production` (default: `development`)
- `PORT`: Backend HTTP port, `1–65535` (default: `5000`)
- `USE_IN_MEMORY_DB`: `true` | `false` (default: `false`). Development-only fallback (`NODE_ENV=development`) that starts an in-memory MongoDB server when no local `mongod` is available. Disallowed when `NODE_ENV=production`. Data in the in-memory instance does not persist across server restarts.
- `CORS_ORIGIN`: Allowed frontend origin for CORS headers (default: `http://localhost:5173`)
- `JSON_BODY_LIMIT`: Express JSON request body limit (default: `1mb`)

#### Frontend Environment (`client/`)

If you need a custom API base URL instead of Vite's `/api` dev proxy, copy `client/.env.example` to `client/.env`:

```bash
cp client/.env.example client/.env
```

**Optional (with defaults):**
- `VITE_API_BASE_URL`: Base URL used by `client/src/api/client.js` (default: `/api`). Leave as `/api` (or unset) during `npm run dev:client` to use the `/api` → `http://localhost:5000` proxy in `client/vite.config.js`. Set to an explicit URL (e.g. `http://localhost:5000/api`) when running the frontend without the Vite dev proxy.

---

## Running the Application

Run backend and frontend in separate terminals from the repository root:

### Backend (`http://localhost:5000`)

```bash
# Development auto-reload (node --watch)
npm run dev

# Production-style start
npm start
```

Verify backend health:

```bash
curl http://localhost:5000/api/health
```

Returns HTTP `200` (`{ "status": "ok", "db": "connected", "uptimeSec": ... }`) when ready, or HTTP `503` when MongoDB is disconnected.

### Frontend (`http://localhost:5173`)

```bash
# Vite React dev server
npm run dev:client

# Production bundle build (outputs to client/dist/)
npm run build:client
```

---

## Running Tests

### Backend Test Suite (Jest + Supertest)

Runs all 10 unit and integration test suites (103 tests) in `server/tests/` against `mongodb-memory-server`:

```bash
npm test
```

### Frontend Unit & Regression Tests (`node --test`)

Runs frontend utility and request race-guard regression tests (6 tests) in `client/client-tests/` via Node's built-in test runner:

```bash
npm --prefix client test
```
