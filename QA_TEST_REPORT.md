# IncidentIQ QA Test Report

**Audit date:** 2026-12-11  
**Workspace:** `D:\IncidentIQ`

## Executive summary

The local application is operational and suitable for a controlled local demonstration, but it is **not ready for untrusted or public deployment**. The backend suite and frontend build pass; focused browser checks confirm the dashboard refresh requests current summary and queue data. Important remaining concerns are the lack of API authentication (including an unauthenticated simulator-reset route), production dependency advisories, limited frontend/E2E coverage, and a possible stale-request race on Incident Detail.

The audit did not restart services, call simulator run/reset endpoints against the live database, confirm/dismiss a root cause, migrate data, or reset the live database. Backend integration tests used their separate `mongodb-memory-server` database.

## 1. Architecture inspected

- Express API with configuration, middleware, validators, routes/controllers, and service-layer event ingestion, correlation, incident lifecycle, root-cause analysis, simulator, and query logic.
- React 18/Vite client with Overview/Incidents, Incident Detail, Events, Simulator, shared layout/components, and Axios API client.
- Mongoose models are exactly **Incident** and **Event**. The model tests verify both model registrations and their indexes. The two-collection architecture remains unchanged.
- Environment schema keys: `NODE_ENV`, `PORT`, `MONGODB_URI`, `USE_IN_MEMORY_DB`, `CORS_ORIGIN`, and `JSON_BODY_LIMIT`. The running API is healthy and connected; no missing required setting is evident. Secret values were not read or printed.

## 2. Modules and functionality inspected/tested

- Event normalization, fingerprinting, validation, ingestion, batching, idempotency, duplicate collapse, and partial failures.
- Correlation Tiers 0–3, environment/run isolation, deterministic tie-breaks, retroactive trigger linking, concurrency, incident escalation, and post-resolution behavior.
- Incident queue filters/search/sort/pagination, summary counts, timeline, notes, status transitions, root-cause APIs, evidence gates, and confirmed-lock behavior.
- Simulator scenario listing, five-scenario sequential isolation, targeted reset behavior in isolated tests, and simulated-vs-real attachment protections.
- Health/configuration, middleware request IDs, malformed JSON, body limits, error mapping, and sanitization.
- Frontend routes and empty/error states, Overview refresh, Events, Simulator, and unknown-route behavior.

Automated coverage does **not** exercise every route/payload combination or every frontend interaction. See remaining gaps below.

## 3. Test frameworks and discovered tests

- Backend: Jest + Supertest + `mongodb-memory-server`; 10 existing suites under `server/tests/`.
- Frontend: no pre-existing test runner or frontend test files. This audit added a Node built-in test script and one focused fingerprint-display test under `client/client-tests/`.
- No configured lint, type-check, or E2E scripts were found.
- No `.git` directory exists at the workspace root. `git status` therefore cannot establish a baseline diff or identify pre-existing uncommitted changes. The only intentional source changes made during this audit are listed in Section 4; generated build output cannot be compared against a Git baseline.

## 4. Files changed

1. `client/package.json` — added `npm test` using Node's built-in test runner.
2. `client/client-tests/formatters.test.js` — verifies that displayed fingerprints are actual unique hashes, not matched signal labels or supporting-row counts.
3. `QA_TEST_REPORT.md` — this requested QA report.

No backend source, schema, correlation, scoring, or API contract was changed. The production build wrote `client/dist/index.html`, `client/dist/assets/index-DRnFPTVr.js`, and `client/dist/assets/index-TqlPBDd1.css`; without Git, their before/after content status cannot be determined. No dependency installation or lockfile change was made.

## 5. Final test results

**Final verification batch: 104 tests passed, 0 failed, 0 skipped.**

- Backend: **10 suites, 103 tests passed**.
- Frontend: **1 test passed**.
- Backend coverage: **92.26% statements, 77.37% branches, 96.2% functions, 93.68% lines**.
- Frontend coverage percentage is not configured/reported.

The first direct coverage run was made while `mongodb-memory-server` had to download its MongoDB test binary; the first suite exceeded its startup hook timeout. After the binary was available, the full backend coverage run passed. A separate exploratory Jest invocation from the workspace root also picked up a frontend test under Jest's broad `tests` glob; the frontend test was moved to `client/client-tests/` and the correctly scoped final backend run passed.

## 6. Backend results

Command: `D:\IncidentIQ\server\node_modules\.bin\jest.cmd --runInBand --forceExit --coverage` (run from `server`).

All 10 suites and 103 tests passed. Coverage is strongest in routes/models and lower in `simulationService.js` (69.11% statements, 36.66% branches), `incidentValidator.js` (73.33% statements, 44.44% branches), and some error-handling branches. These are measurable coverage gaps, not observed failures.

The suite covers validation and malformed payloads, database isolation, duplicate/retry behavior, query boundaries, lifecycle and evidence guardrails, and simulator isolation. The sequential five-scenario test runs without intermediate resets inside that test and verifies separate runs. Tests clear only their isolated in-memory test database.

## 7. Frontend and integration results

Commands:

- `npm --prefix D:\IncidentIQ\client test` — **1/1 passed**.
- `npm --prefix D:\IncidentIQ\client run build` — **passed**, 2,250 modules transformed.

Browser smoke checks visited Overview, Incidents, Events, Simulator, an unknown route, and a nonexistent Incident Detail ID. Empty states rendered; the invalid incident displayed a structured `RESOURCE_NOT_FOUND` error instead of crashing. The Simulator listed all five scenarios. No simulation or reset button was activated.

On Overview, two successive Refresh clicks each caused a fresh `GET /api/incidents?...` and returned HTTP 200 with both `items` and `summaryCounts`. The button was enabled after both requests. Source inspection confirms loading disables the button and animates its icon; transient loading was not directly sampled because the local responses completed quickly.

The live API returned health `ok`, database `connected`, **0 incidents**, **0 events**, and **5 scenarios**. Node listeners were present on ports 5000 and 5173. Because the live dataset was empty, detailed populated-incident interactions were exercised only by isolated backend tests, not against live data.

## 8. E2E and edge-case status

There is no repository E2E framework. The integrated browser checks were manual smoke tests, not a Playwright suite. Search/filter interactions with populated data, responsive breakpoints, keyboard/accessibility behavior, and network-delay/race scenarios remain unverified in a browser.

The backend tests do cover repeated requests, concurrent duplicate ingestion, malformed JSON, invalid IDs, missing fields, size bounds, pagination/filter validation, and empty list behavior. Large-scale load, production MongoDB failures, and process restart/recovery were not exercised.

## 9. Security findings

- **Authentication/authorization:** no authentication or authorization middleware was found. `POST /api/simulations/reset` is unauthenticated and can remove simulator data; keep this service isolated from untrusted networks or add access control before exposure.
- **Headers/CORS:** Helmet is enabled. Live health responses included `nosniff`, `SAMEORIGIN`, CSP, and COOP headers and omitted `X-Powered-By`. CORS uses the configured single-origin value, defaulting to `http://localhost:5173`; CORS is not an authorization control.
- **Input/error handling:** Zod validation and structured error handling are present and tested. Mongoose is used rather than SQL; no `dangerouslySetInnerHTML`, direct `innerHTML` assignment, or `eval()` use was found in the inspected source.
- **Secret scan:** no likely hard-coded credential assignments were found in `server/src` or `client/src`. This was a targeted source scan, not a Git-history scan; Git metadata is absent and `.env` values were not inspected.
- **Dependency audit:** full npm audit reports **23 backend advisories** (18 moderate, 1 high, 4 critical) and **4 frontend advisories** (2 moderate, 2 high). Production-only audit reports **3 backend** (2 critical MongoDB/Mongoose, 1 high Zod) and **2 frontend** (1 high and 1 moderate React Router). Available remediation requires major upgrades (including Mongoose 9, Zod 4, React Router 7, and Vite 8); no dependency upgrades were applied.

## 10. Bugs, behavior, and remaining issues

- **Dashboard Refresh:** working in the current workspace. It issues the combined incident-list request that returns queue rows and summary counts; two repeated refreshes succeeded. No dashboard runtime change was needed.
- **Incident Detail stale-request race:** `loadWorkspace` starts incident and timeline requests on ID/filter changes without a request-generation guard. A slower prior response may overwrite newer page state. A controlled browser reproduction could not be completed because the browser API mock did not intercept the live request; this remains a code-inspection finding and an unverified risk.
- **Confirmation UI/backend gate mismatch:** the UI enables based on score and unique fingerprint count, while the backend independently verifies persisted fingerprints plus distinct roles or services. The server remains authoritative and rejects insufficient evidence. No confirmation behavior was changed during this audit.
- A proposed edit to the Incident Detail confirmation control was denied by the workspace approval process; it was not applied. The gate mismatch is therefore still outstanding.
- **Specification consistency:** `PROJECT_SPEC.md` describes `independentSignalCount` as distinct role/service/fingerprint tuples, while the engine currently sets it to the unique-fingerprint count and applies role/service diversity as a separate gate. The behavior and scoring rules were not altered; this spec/implementation discrepancy remains to reconcile.
- Correlation priorities/windows and deterministic tie-breakers were not changed. Root-cause score formulas, thresholds, confirmation behavior, and the two-collection architecture were not changed.
- React Router emitted its two documented v7 future-flag warnings in the browser. The production bundle is **712.32 kB** (204.07 kB gzip), triggering Vite's >500 kB chunk warning.

## 11. Commands and operations

Executed: backend Jest suite/coverage; frontend Node test suite; Vite production build; full and production-only `npm audit` for both packages; safe source credential/XSS-pattern searches; GET-only local API health/list/scenario checks; integrated-browser route and refresh checks.

Not executed: simulator run/reset against the live database, root-cause confirm/dismiss, destructive database operations, migrations, service restart, dependency upgrades, or deployment.

## 12. Readiness assessment

**Controlled local demonstration: ready with caveats. Public/production deployment: not ready.** Resolve authentication/access control for all mutation routes, review and approve major dependency upgrades, reconcile the root-cause field contract, and add frontend race/E2E coverage before broader exposure. Current live database health and the verified local refresh workflow are good; test coverage does not remove the stated security and integration gaps.
