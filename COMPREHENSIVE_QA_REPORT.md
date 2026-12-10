# IncidentIQ Comprehensive QA Audit

**Audit date:** 2026-12-11  
**Workspace:** `D:\IncidentIQ`  
**Audit type:** Read-only application QA; no application fixes applied

## Executive summary

| Area | Result |
|---|---|
| Backend automated tests | **PASS** — 10 suites, 103 tests |
| Frontend automated tests | **PASS** — 5 tests |
| Frontend production build | **PASS with warning** — JavaScript bundle exceeds Vite's 500 kB advisory threshold |
| Backend API smoke checks | **PASS** for read-only health, list, scenario, and validation requests |
| Browser checks | **PASS for exercised routes and viewports**; populated live incident flows were unavailable |
| Incident Detail request-guard fix | **VERIFIED** by source integration and four focused race/invalidation tests |
| Production dependency audit | **FINDINGS** — 3 backend and 2 frontend production advisories |
| Authentication | **HIGH deployment risk if exposed** — no application authentication/authorization middleware was found; authentication is also explicitly out of scope in the current project specification |

No application source, database records, dependencies, configuration, or environment files were intentionally changed. The build generated/updated the normal `client/dist` output. Backend tests use `mongodb-memory-server`; live API probes used only `GET` and `OPTIONS`. No simulator run/reset, event ingestion, incident note/status update, root-cause action, migration, or database reset was performed.

## 1. Discovery and test tooling

- Node.js `v22.17.1`; npm `10.9.2`.
- Separate Express/Mongoose backend and React/Vite frontend packages.
- Backend: Jest + Supertest; 10 suites under `server/tests/`.
- Frontend: Node's built-in test runner; 2 test files under `client/client-tests/`.
- Frontend production build: Vite.
- Integrated browser automation was available and used against the already-running local app.
- The root `npm test` script runs the backend suite only. The client suite was invoked separately.
- No lint, static type-check, or repository E2E test script was found.
- The workspace has no Git metadata, so a repository diff/baseline could not be established.

The backend test setup creates a MongoDB memory server and disconnects/stops it at teardown. Test data therefore did not target the running app database.

## 2. Automated test and build results

### Backend

Command: `npm test` from `D:\IncidentIQ` (root script delegates to `server`).

- **10/10 suites passed**
- **103/103 tests passed**
- Covered ingestion and validation, event normalization, duplicate/idempotent ingestion, batch partial failures, correlation tiers and isolation, incident lifecycle, queue/timeline/notes, root-cause scoring and confirmation guardrails, simulator scenarios in the isolated test database, models/indexes, health/configuration, and error middleware.
- Jest ran with the project's `--forceExit` option and printed its standard open-handle diagnostic suggestion. No `--detectOpenHandles` diagnostic was run.

### Frontend

Command: `npm --prefix D:\IncidentIQ\client test`.

- **5/5 tests passed**
- Includes fingerprint display behavior and four Incident Detail request-guard cases: newest response wins, stale completion does not clear active loading, stale failure is ignored, and invalidated requests do not update state.

### Production build

Command: `npm --prefix D:\IncidentIQ\client run build`.

- **PASS** — Vite `5.4.21`; 2,251 modules transformed.
- Output: JS `712.93 kB` (`204.31 kB` gzip); CSS `25.75 kB` (`5.43 kB` gzip).
- **Warning:** Vite reports a minified chunk larger than 500 kB.

## 3. Incident Detail request-guard verification

The previously implemented race fix is present and wired into `IncidentDetailPage`:

- The page owns a persistent `createRequestGuard()` instance and delegates incident + timeline loads to `loadIncidentWorkspace()`.
- The effect cleanup calls `guard.invalidate()`.
- The helper checks whether a request remains current before committing success, error, or loading-state changes.
- The four focused race/invalidation tests all passed as part of the five-test client suite.

**Conclusion:** the earlier stale-response risk recorded in `QA_TEST_REPORT.md` is superseded by the implementation and tests currently present. This audit verified the helper's controlled asynchronous cases and the page's source integration; it did not reproduce a delayed-request race through a populated browser incident workspace.

## 4. Read-only API and database integration checks

The local API was available on port 5000 and the frontend on port 5173. The UI health indicator reported the API reachable and the database connected. API requests returned JSON and request IDs.

| Request | Result | Observation |
|---|---:|---|
| `GET /api/health` | 200 | `status: ok`; database connected |
| `GET /api/incidents` | 200 | Expected `items`, `summaryCounts`, and `pagination` shape; 0 live incidents |
| `GET /api/events` | 200 | Expected `items` and `pagination` shape; 0 live events |
| `GET /api/simulations/scenarios` | 200 | 5 scenarios returned |
| `GET /api/incidents?status=invalid` | 400 | Structured `VALIDATION_ERROR` |
| `GET /api/events?limit=101` | 400 | Structured `VALIDATION_ERROR` |

Response headers observed included `X-Request-Id`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, and no `X-Powered-By`.

The small live dataset is an important limitation: live list/detail pages showed empty states. Populated API lifecycle/correlation behaviors were exercised by automated integration tests against the isolated test database, not against live records.

## 5. Browser and responsive UI checks

Using the integrated browser against the running frontend:

- `/`, `/incidents`, `/events`, and `/simulator` loaded and rendered their expected page headings.
- A malformed Incident Detail ID rendered a structured validation error rather than crashing the page.
- An unknown route rendered the not-found page.
- Mobile navigation exposed Overview, Incidents, Events, and Simulator links.
- Dashboard status/search filters and Events service/category filters generated requests with the corresponding query parameters.
- The Simulator displayed all five scenarios. The run-ID reset control was disabled without a run ID. No run/reset controls were activated.
- No uncaught browser page errors were observed.
- No horizontal overflow was observed at 390 px for the checked routes, at 768 px for Incidents and Events, or at 1440 px for the dashboard.
- React Router emitted its two v7 future-flag warnings in the development browser. The malformed-ID check also produced expected HTTP 400 console entries.

Because no live incidents existed, populated Incident Detail panels, timeline filtering/highlighting, notes/status/root-cause UI actions, and confirmation dialogs could not be fully exercised in the browser without creating data. These were not triggered to preserve the read-only constraint.

## 6. Security observations

### High — no authentication/authorization on API routes

`server/src/app.js` installs Helmet, CORS, request-ID, JSON parsing, and API routes, but no authentication or authorization middleware. The mounted event, incident, and simulation routers expose write operations including event ingestion, notes/status/root-cause actions, simulation execution, and simulator reset. The project specification lists authentication/RBAC as a non-goal for this assessment build, so this is not a scope regression; it is a **high deployment risk if the API is reachable by untrusted users or networks**.

**Recommendation:** keep the API restricted to trusted local/private networks or put an approved authentication/access-control layer in front of it before broader deployment. CORS is not an authorization control. No mutating route was invoked during this audit.

### Production dependency advisories

Read-only `npm audit --omit=dev` results:

- Backend: **3 findings** — 2 critical MongoDB driver advisories (through Mongoose) and 1 high Zod advisory.
- Frontend: **2 findings** — 1 high and 1 moderate React Router advisory.
- npm reported that available automatic fixes would require breaking major-version upgrades. No dependency changes were made.

**Recommendation:** review the cited npm advisory details, plan compatible major-version upgrades, and rerun the full suites/build before deployment.

### Other checks

- CORS preflight for the configured local origin returned 204. A preflight from an unrelated origin did not receive that origin in `Access-Control-Allow-Origin`; it received the configured local origin instead.
- Validation and centralized errors are covered by backend tests, including malformed JSON, payload limits, invalid IDs, and sanitized internal errors.
- Authentication was not tested by sending mutations; absence was determined by route/middleware inspection.

## 7. Performance observations

Ten sequential read-only requests per endpoint were sampled locally; times are milliseconds:

| Endpoint | p50 | p95 | Max |
|---|---:|---:|---:|
| `/api/health` | 4.00 | 67.21 | 67.21 |
| `/api/incidents` | 5.35 | 6.69 | 6.69 |
| `/api/events` | 4.39 | 5.44 | 5.44 |
| `/api/simulations/scenarios` | 2.00 | 3.02 | 3.02 |

These are low-volume local smoke measurements against an empty dataset, not a load test or production performance guarantee. The production JS chunk warning is the main measurable frontend performance concern.

## 8. Findings and recommended actions

| Severity | Finding | Evidence / impact | Recommended action |
|---|---|---|---|
| **High (conditional exposure)** | API routes have no application authentication/authorization | Mutating routes are mounted without auth middleware; project spec explicitly scopes auth out | Restrict network exposure or add an approved access-control layer before deployment beyond trusted local use |
| **High/Critical** | Production dependency advisories | Backend audit: 2 critical + 1 high; frontend: 1 high + 1 moderate | Schedule reviewed major upgrades and regression testing; do not use automatic breaking upgrades without review |
| **Medium** | Large production JavaScript chunk | 712.93 kB minified; Vite's 500 kB warning threshold exceeded | Consider route-level splitting or deliberate chunking and remeasure |
| **Low** | React Router future-flag warnings | Two development-console warnings during route visits | Evaluate flags/upgrades alongside the router dependency review |
| **Coverage limitation** | Populated browser incident workflows were unavailable | Live API contained 0 incidents and 0 events; mutating actions were intentionally not used | Add deterministic UI/E2E fixtures for populated incident detail, timeline filters, and lifecycle flows |
| **Coverage limitation** | Load, sustained performance, and production DB failure recovery not exercised | Only 10 low-volume local GET samples; no load/failure injection run | Perform a separately approved, controlled non-production resilience/performance exercise |

No functional defect was observed in the exercised read-only API paths, browser routes, filters, responsive checks, or request-guard unit scenarios.

## 9. Explicitly not tested

- Simulator run/reset against the live database.
- Live event ingestion or incident creation.
- Incident notes, status transitions, root-cause confirmation/dismissal, or reanalysis against live data.
- Populated live Incident Detail/timeline interactions.
- Sustained load, production-scale data, MongoDB outage/recovery, or service restart behavior.
- Mutation-route authorization by sending write requests.
- Full accessibility audit, assistive-technology testing, and exhaustive browser/device matrix.
- Dependency remediation or source/configuration changes.

These omissions were intentional to preserve existing data and avoid unapproved changes.

## 10. Audit boundary and artifacts

- No application source or business logic was edited.
- No database record in the running application's database was created, updated, or deleted.
- No dependency, configuration, or environment-file change was made.
- The production build generated/updated `client/dist` output as part of the requested build check.
- This report supersedes stale conclusions in `QA_TEST_REPORT.md` about the Incident Detail request race and the earlier frontend test count.
