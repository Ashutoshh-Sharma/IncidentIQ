# IncidentIQ Production Dependency Security Review

**Review date:** 2026-12-11  
**Workspace:** `D:\IncidentIQ`  
**Scope:** Read-only review of production dependency advisories, lockfile resolution, package usage, and compatible patched releases

## Executive summary

**Remediation follow-up:** After this read-only review, the user explicitly approved remediation of MongoDB/Mongoose, Zod, and React Router. Their upgrades and focused compatibility changes are now complete; verified results are recorded in the follow-up section at the end of this document. The original findings and evidence below remain the baseline review.

No source, manifest, lockfile, environment, configuration, or database changes were made. No package was installed, removed, or upgraded. `npm audit --omit=dev --json` was run separately for the server and client and returned exit code 1 because advisories were present. Official GitHub Advisory Database pages and npm registry metadata were checked for severity, affected ranges, fixes, and current release metadata.

The five advisory issues summarized in `COMPREHENSIVE_QA_REPORT.md` resolve to:

- The MongoDB driver is nested under direct dependency `mongoose@8.24.13` and resolves to vulnerable `mongodb@6.20.0`.
- `zod@3.25.76` is a direct backend dependency.
- `react-router@6.30.6` is brought in by direct frontend dependency `react-router-dom@6.30.6`.
- **Severity correction:** the MongoDB SRV-validation advisory is Critical; the MongoDB timeout advisory is **High**, not Critical according to its individual GHSA record.
- **Fresh-feed expansion:** the current frontend audit exposes four React Router GHSA records, rather than only two: three Moderate and one High. The two additional records are listed below.

The lockfiles currently resolve the packages below; `npm ls --omit=dev` confirmed the production dependency paths.

## Advisory findings

| Advisory | Installed package and dependency path | Individual severity | Affected range | Patched version(s) |
|---|---|---:|---|---|
| [GHSA-qmhq-mh7j-xr7c](https://github.com/advisories/GHSA-qmhq-mh7j-xr7c), CVE-2026-126837 — crafted MongoDB SRV target can redirect driver traffic | `server`: `mongoose@8.24.13` → `mongodb@6.20.0`; `mongoose` is direct | **Critical** | `mongodb >=3.3.3 <7.8.0` | `mongodb@7.8.0` |
| [GHSA-77w5-j825-v4qm](https://github.com/advisories/GHSA-77w5-j825-v4qm), CVE-2026-119179 — timed-out operation reply can be reused by a later operation | `server`: `mongoose@8.24.13` → `mongodb@6.20.0`; `mongoose` is direct | **High** | `>=6.11.0 <6.22.0`; `>=7.0.0 <7.8.0` | `mongodb@6.22.0` or `mongodb@7.8.0` |
| [GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5), CVE-2023-54404 — excessive memory from oversized unconstrained array validation | `server`: direct `zod@3.25.76` | **High** | `zod <4.6.6` | `zod@4.6.6` |
| [GHSA-wrjc-x8rr-h8h6](https://github.com/advisories/GHSA-wrjc-x8rr-h8h6), CVE-2026-53669 — backslash navigation open redirect | `client`: `react-router-dom@6.30.6` → `react-router@6.30.6`; `react-router-dom` is direct | **Moderate** | `react-router >=6.0.0 <7.18.0` | `react-router@7.18.0` |
| [GHSA-337j-9hxr-rhxg](https://github.com/advisories/GHSA-337j-9hxr-rhxg), CVE-2026-53666 — constructor injection during SSR error hydration | Same React Router path | **Moderate** | `react-router >=6.4.0 <7.18.0` | `react-router@7.18.0` |
| [GHSA-7m2v-44vx-v55w](https://github.com/advisories/GHSA-7m2v-44vx-v55w), CVE-2026-139997 — tab-character redirect normalization bypass | Same React Router path | **Moderate** | `react-router >=6.4.0 <7.18.3` | `react-router@7.18.3` |
| [GHSA-x8j4-g9rr-8j87](https://github.com/advisories/GHSA-x8j4-g9rr-8j87), CVE-2026-139998 — polynomial-time ReDoS in route matching | Same React Router path | **High** | `react-router >=6.0.0 <7.18.3` | `react-router@7.18.3` |

### Audit-summary reconciliation

The parsed npm audit metadata summaries were:

- Backend: `total: 3`, `critical: 2`, `high: 1`.
- Frontend: `total: 2`, `high: 1`, `moderate: 1`.

The individual advisory records returned by npm and the GitHub Advisory Database identify the MongoDB issues as **one Critical and one High**, and the React Router issues as **one High and three Moderate**. The aggregate npm counters and number of advisory records therefore should not be read as a one-row-per-GHSA severity count. The previous report's “two Critical MongoDB advisories” is not accurate at the individual GHSA level; its two-item React Router summary is also incomplete against the current advisory feed.

## Installed versions and dependency evidence

`npm ls --omit=dev --all` reported:

```text
incidentiq-server
+-- mongoose@8.24.13
| `-- mongodb@6.20.0
`-- zod@3.25.76

incidentiq-client
`-- react-router-dom@6.30.6
  `-- react-router@6.30.6
```

Relevant declarations and lock entries:

- `server/package.json`: direct `mongoose: ^8.9.5`, `zod: ^3.24.1`.
- `server/package-lock.json`: Mongoose `8.24.13` at `node_modules/mongoose`; its nested MongoDB driver is `6.20.0` at `node_modules/mongoose/node_modules/mongodb`; Zod is `3.25.76`.
- `client/package.json`: direct `react-router-dom: ^6.28.0`.
- `client/package-lock.json`: `react-router-dom@6.30.6` and its `react-router@6.30.6` dependency.

An unrelated top-level MongoDB dependency is also present in the backend development tree. It is not the production driver path used by Mongoose; the vulnerable production resolution is the nested `mongodb@6.20.0`.

## Patched releases and major-version implications

Registry metadata was checked on 2026-12-11:

| Dependency | Minimum relevant patch | Current release observed | Upgrade impact |
|---|---|---|---|
| MongoDB driver | `7.8.0` fixes both listed driver advisories; `6.22.0` fixes only the timeout advisory | `7.10.0` | Mongoose 8.24.13 pins `mongodb ~6.20.0`, so an independent driver update to 7.x is outside its supported range. npm audit identifies `mongoose@9.13.4` as the remediation, a major upgrade; that release uses `mongodb ~7.9`. |
| Zod | `4.6.6` | `4.6.7` | Major upgrade from Zod 3 to Zod 4. |
| React Router | `7.18.3` fixes the current set of four advisories | `7.18.7` for both `react-router` and `react-router-dom` | Major upgrade from React Router 6 to 7. Keep the two router packages on the same release line. |

The resolved Mongoose 9.13.4 registry metadata requires Node `>=20.19.0` and declares `mongodb ~7.9`. React Router 7.18.7 requires Node `>=20.0.0`. The workspace runtime checked for this review was Node `v22.17.1`, which meets both stated engine minimums; deployment runtimes should still be checked separately.

## Application compatibility and applicability notes

### Mongoose and MongoDB driver

- The critical SRV issue applies to `mongodb+srv://` connection strings. Applications using ordinary `mongodb://` host lists are not affected by that specific issue. The configured URI was not inspected because it may contain sensitive connection information; deployment impact therefore remains conditional on the URI scheme.
- The High timeout issue affects apps that set the driver's `timeoutMS` option. `server/src/config/db.js` explicitly passes `serverSelectionTimeoutMS` and `autoIndex`, not `timeoutMS`; a URI option was not examined.
- Mongoose 8.24.13 requires `mongodb ~6.20.0`. Pinning a top-level driver or forcing a 7.x override would not be a safe substitute for moving to a Mongoose release that supports the patched driver.
- Existing server code uses conventional Mongoose schemas, `connect()`, `lean()`, aggregates, and query updates. No Mongoose middleware/callback patterns or MongoDB update-pipeline use were found.
- There are multiple `findOneAndUpdate` calls with `{ new: true }` in `server/src/services/correlationService.js` and `incidentService.js`. Mongoose 9.2 deprecates `new`/`returnOriginal` in favor of `returnDocument`; the old option still works but can emit deprecation warnings. Include these call sites in the migration review.
- Mongoose 9 has other major-version changes, including Node `>=20.19.0` and stricter behavior around update pipelines. The current source search did not find update-pipeline updates.

### Zod

- The advisory is specifically about validating very large arrays without a length constraint. The app's batch schema in `server/src/validators/eventValidator.js` caps the `events` array at 200 items; the Express JSON body size is also configurable. This constrains the obvious exposed array path, but does not remove the need to update the vulnerable dependency.
- Zod 4 drops `required_error`; the event schema uses it for required source/service/eventType/message fields and the batch envelope.
- `server/src/validators/common.js` uses `.record(z.unknown())`; review/migrate this against Zod 4's record key/value schema API.
- Review changed default behavior and error customization while preserving the structured validation response. `safeParse`, `.issues`, and `superRefine` are used in configuration, validation middleware, and error handling; the current tests assert these contracts.

### React Router

- The app uses declarative `BrowserRouter`, `Routes`, `Route`, `Link`/`NavLink`, `Outlet`, and routing hooks. React Router's current declarative-mode docs retain the same core routing pattern, but a v6-to-v7 major upgrade still requires route and navigation regression checks.
- The SSR hydration constructor-injection advisory explicitly does not affect Declarative Mode. This app uses `BrowserRouter`/`Routes` and no SSR hydration path was found.
- Redirect advisories require attacker-controlled navigation/redirect paths in affected modes. No such redirect destination was found in the inspected app source; current links are internal route paths. This reduces observed app-specific exposure but does not make the package version patched.
- The route-matching ReDoS advisory includes Declarative Mode and is the most directly applicable of the router findings. Test malformed/long route paths and ensure navigation remains responsive after upgrade.

## Recommended safest upgrade sequence

Apply each upgrade in a separate reviewed change so failures are attributable and rollback is simple. No upgrade was performed in this review.

1. **Mongoose + MongoDB driver together:** move from Mongoose 8 to an audit-cleared Mongoose 9 release that carries MongoDB driver 7.8+ (the registry remediation observed was Mongoose 9.13.4 with `mongodb ~7.9`). Do not force MongoDB 7 into Mongoose 8's `~6.20.0` range. Check all deployed Node versions against `>=20.19.0`. Review the `new: true` call sites for `returnDocument: 'after'`.
2. **Zod:** move to Zod 4.6.7 after adapting `required_error` and record schemas. Keep payload-size and array bounds intact. Run the entire backend suite because validation, normalization, error formatting, and ingestion are cross-cutting.
3. **React Router:** update `react-router-dom` and resolved `react-router` together to 7.18.7 (or a later audited release). Verify route matching, nested layout/outlet context, all page links, invalid IDs, unknown routes, and path handling.
4. **Final verification:** run both packages' test suites, frontend production build, both production audits, and dependency-tree checks. Do not rely on `npm audit fix --force`; the required major upgrades need reviewed compatibility work.

## Regression commands to run after upgrades

These are recommended for the future remediation change and were **not run** in this read-only review.

### After Mongoose/MongoDB update

```powershell
Set-Location D:\IncidentIQ
npm test
npm --prefix D:\IncidentIQ\server audit --omit=dev
npm --prefix D:\IncidentIQ\server ls --omit=dev mongoose mongodb
```

`npm test` runs all 10 Jest/Supertest suites against the isolated MongoDB memory server, including model/index, ingestion, correlation concurrency, lifecycle, timeline, simulator, and root-cause behavior.

### After Zod update

```powershell
Set-Location D:\IncidentIQ
npm test
npm --prefix D:\IncidentIQ\server audit --omit=dev
npm --prefix D:\IncidentIQ\server ls --omit=dev zod
```

Pay particular attention to `eventIngestion.test.js`, `investigationAndSimulator.test.js`, `middleware.test.js`, `health.test.js`, and `models.test.js`; the full backend suite is recommended because validation and error-envelope helpers are shared.

### After React Router update

```powershell
npm --prefix D:\IncidentIQ\client test
npm --prefix D:\IncidentIQ\client run build
npm --prefix D:\IncidentIQ\client audit --omit=dev
npm --prefix D:\IncidentIQ\client ls --omit=dev react-router-dom react-router
```

Browser smoke coverage should revisit `/`, `/incidents`, `/events`, `/simulator`, valid and invalid incident routes, unknown routes, and malformed/long paths. Use a disposable test fixture if populated incident pages are needed.

### Final combined verification

```powershell
Set-Location D:\IncidentIQ
npm test
npm --prefix D:\IncidentIQ\client test
npm --prefix D:\IncidentIQ\client run build
npm --prefix D:\IncidentIQ\server audit --omit=dev
npm --prefix D:\IncidentIQ\client audit --omit=dev
```

## Commands executed and results

The following non-mutating commands/queries were used. The JSON audit output was parsed in PowerShell to display each advisory's GHSA, severity, range, title, URL, and npm remediation target.

### Production audits

```powershell
npm --prefix D:\IncidentIQ\server audit --omit=dev --json
npm --prefix D:\IncidentIQ\client audit --omit=dev --json
```

- Both returned exit code **1**, expected because audit findings exist.
- Server: advisory records for `mongodb` (Critical SRV, High timeout) and `zod` (High).
- Client: four `react-router` advisory records (one High, three Moderate).

### Installed production dependency trees

```powershell
npm --prefix D:\IncidentIQ\server ls --omit=dev --all mongoose mongodb zod
npm --prefix D:\IncidentIQ\client ls --omit=dev --all react-router-dom react-router
npm --prefix D:\IncidentIQ\server ls --omit=dev --parseable mongoose mongodb zod
npm --prefix D:\IncidentIQ\client ls --omit=dev --parseable react-router-dom react-router
```

All commands completed successfully and confirmed the dependency paths and installed versions shown above.

### Registry version and engine checks

```powershell
npm view mongoose version engines dependencies.mongodb
npm view mongodb@6.22.0 version
npm view mongodb@7.8.0 version
npm view mongodb@7.10.0 version
npm view zod@4.6.6 version
npm view zod@4.6.7 version
npm view react-router-dom@7.18.3 version engines
npm view react-router-dom@7.18.7 version engines
npm view mongoose@8.24.13 version dependencies.mongodb
npm view mongoose@9.13.4 version engines dependencies.mongodb
npm view react-router@7.18.7 version engines
```

All queries completed successfully. Results are summarized in “Patched releases and major-version implications.”

### Runtime and source inspection

```powershell
node --version
npm --version
rg -n '"node_modules/mongoose"|"node_modules/mongoose/node_modules/mongodb"|"node_modules/mongodb"|"node_modules/zod"|"node_modules/react-router-dom"|"node_modules/react-router"|"version": "(8\.24\.13|6\.20\.0|3\.25\.76|6\.30\.6)"' D:\IncidentIQ\server\package-lock.json D:\IncidentIQ\client\package-lock.json
rg -n 'required_error|MAX_BATCH_SIZE|new:\s*true|serverSelectionTimeoutMS|BrowserRouter|useNavigate|useParams|useLocation' D:\IncidentIQ\server\src D:\IncidentIQ\client\src
rg -n 'record\(' D:\IncidentIQ\server\src\validators\common.js
```

The runtime reported Node `v22.17.1` and npm `10.9.2`. Source searches were read-only and identified the compatibility-sensitive usages described above.

### External advisory and migration sources

- GitHub Advisory Database: the seven GHSA links in the advisory table above.
- Mongoose migration guide: <https://mongoosejs.com/docs/migrating_to_9.html>
- Zod v4 changelog: <https://zod.dev/v4/changelog>
- React Router declarative installation/mode documentation: <https://reactrouter.com/start/declarative/installation>

## Audit boundary

No tests or builds were run because no packages were changed; the regression commands above are for the remediation phase. No environment file or connection URI was opened, no database was accessed, and no dependency operation that writes to the workspace was performed. This file is the only requested deliverable created by this investigation.

## Approved remediation follow-up

The following work was performed after the original read-only review, following the user's explicit selection of MongoDB/Mongoose, Zod, and React Router. No database records, environment files, or configuration files were changed.

### Changes made

- Backend direct dependencies now declare `mongoose@^9.13.4` and `zod@^4.6.7`; the installed production tree is `mongoose@9.13.4` → `mongodb@7.9.1`, plus `zod@4.6.7`.
- Mongoose 9 compatibility: updated `findOneAndUpdate` result-selection options from `{ new: true }` to `{ returnDocument: 'after' }` in `server/src/services/correlationService.js` and `server/src/services/incidentService.js`.
- Zod 4 compatibility: migrated `required_error` to Zod 4 `error` callbacks and changed record schemas to `z.record(z.string(), z.unknown())` in the server validators. Removed the empty-object default from bounded records so an absent `attributes` field stays absent and the existing `metadata` alias fallback remains effective.
- The backend Jest command now starts Node with `--experimental-vm-modules`, required by the MongoDB driver 7 dynamic import under the current Jest setup.
- Frontend direct dependency now declares `react-router-dom@^7.18.7`; its installed dependency is `react-router@7.18.7`.

### Verification results

| Check | Result |
|---|---|
| Focused event ingestion and normalizer tests | Passed: 2 suites, 27 tests |
| Full backend suite (`npm test`) | Passed: 10 suites, 103 tests |
| Frontend tests (`npm --prefix D:\IncidentIQ\client test`) | Passed: 5 tests |
| Frontend production build | Passed with Vite's existing warning that the minified JS chunk exceeds 500 kB |
| Browser route smoke after router upgrade | Passed for `/`, `/events`, `/simulator`, `/incidents/not-a-valid-id`, and `/does-not-exist`; API-dependent incident content was unavailable because the backend was not running |
| Backend production audit | `found 0 vulnerabilities` |
| Frontend production audit | `found 0 vulnerabilities` |
| Installed production dependency trees | Confirmed Mongoose 9.13.4 / MongoDB 7.9.1 / Zod 4.6.7 and React Router DOM / React Router 7.18.7 |

### Exact follow-up commands and results

```powershell
npm --prefix D:\IncidentIQ\server test -- --runTestsByPath tests/eventIngestion.test.js tests/eventNormalizer.test.js
```

Exit code 0; 2 suites and 27 tests passed. This specifically rechecked metadata alias handling and event normalization after the Zod 4 schema adjustment.

```powershell
Set-Location D:\IncidentIQ\server
node -e "const {rawEventInputSchema}=require('./src/validators/eventValidator'); const raw={source:'api-gateway',service:'api-gateway',environment:'staging',category:'metric_anomaly',level:'warn',eventType:'latency-p99-spike',message:'P99 latency reached 1450ms',timestamp:'2026-12-10T10:06:00.000Z',metadata:{p99LatencyMs:1450}}; console.log(JSON.stringify(rawEventInputSchema.parse(raw)));"
```

Exit code 0; parsed output retained the provided `metadata` and did not insert an empty `attributes` object.

```powershell
Set-Location D:\IncidentIQ
npm test
```

Exit code 0; all 10 backend suites and 103 tests passed.

```powershell
npm install --prefix D:\IncidentIQ\client react-router-dom@^7.18.7
```

Exit code 0; npm updated the client dependency tree. npm's install-time audit summary reported 2 vulnerabilities across the full dependency graph; the production-only audit below subsequently reported zero. No `npm audit fix` command was run.

```powershell
npm --prefix D:\IncidentIQ\client test
npm --prefix D:\IncidentIQ\client run build
npm --prefix D:\IncidentIQ\client audit --omit=dev
npm --prefix D:\IncidentIQ\client ls react-router react-router-dom --depth=1
```

All commands exited 0. Frontend tests passed 5/5, Vite production build succeeded (with the chunk-size warning noted above), audit reported zero production vulnerabilities, and both router packages resolved to 7.18.7.

```powershell
npm --prefix D:\IncidentIQ\server audit --omit=dev
npm --prefix D:\IncidentIQ\client audit --omit=dev
npm --prefix D:\IncidentIQ\server ls --omit=dev mongoose mongodb zod
npm --prefix D:\IncidentIQ\client ls --omit=dev react-router react-router-dom
```

All commands exited 0. Both production audits reported zero vulnerabilities. The dependency-tree outputs confirmed the patched versions listed above.

### Browser route smoke

The client was started without launching the backend or connecting to a database:

```powershell
Set-Location D:\IncidentIQ\client
.\node_modules\.bin\vite.cmd --host 127.0.0.1
```

In the integrated browser, direct navigation rendered:

| Route | Observed page title | Observed result |
|---|---|---|
| `/` | `Overview | IncidentIQ` | Operations Overview rendered |
| `/events` | `Event Explorer | IncidentIQ` | Events rendered |
| `/simulator` | `Scenario Simulator | IncidentIQ` | Scenario Simulator rendered |
| `/incidents/not-a-valid-id` | `Incident Investigation | IncidentIQ` | Route rendered; server-backed detail content could not be verified |
| `/does-not-exist` | `IncidentIQ — Production Incident Investigation Platform` | Page not found rendered |

The app correctly displayed its API/database-unreachable indicator and API requests returned HTTP 500 because no backend was running. This prevented verification of server-backed detail data, but did not prevent checking frontend route resolution. The Vite process was stopped after the smoke test.

## Final read-only verification

**Verification date:** 2026-12-11  
**Scope:** Final approved dependency-remediation state in `D:\IncidentIQ`. No source, package manifest, lockfile, configuration, environment, or database changes were made during this verification. This section supplements the original review and remediation record above.

### Production dependency audits

Both required commands returned parseable npm audit JSON with exit code **0**. In each case, `metadata.vulnerabilities` confirmed zero findings, and the JSON contained no advisory records.

| Exact command | Exit code | `metadata.vulnerabilities` | Remaining production advisories |
|---|---:|---|---|
| `npm --prefix D:\IncidentIQ\server audit --omit=dev --json` | 0 | `{"info":0,"low":0,"moderate":0,"high":0,"critical":0,"total":0}` | None |
| `npm --prefix D:\IncidentIQ\client audit --omit=dev --json` | 0 | `{"info":0,"low":0,"moderate":0,"high":0,"critical":0,"total":0}` | None |

### Installed and locked versions

`npm ls --all` and both package-lock files were checked. The backend contains two MongoDB driver copies; only the Mongoose-nested copy is in the production dependency tree.

| Package | Installed and locked version | Dependency path / scope |
|---|---:|---|
| Mongoose | 9.13.4 | `server/node_modules/mongoose`, production |
| MongoDB driver | 7.9.1 | `server/node_modules/mongoose/node_modules/mongodb`, production |
| MongoDB driver | 6.22.0 | `server/node_modules/mongodb`, development-only; used by MongoDB Memory Server |
| Zod | 4.6.7 | `server/node_modules/zod`, production |
| MongoDB Memory Server / core | 10.4.3 / 10.4.3 | Backend test dependency |
| React Router DOM | 7.18.7 | `client/node_modules/react-router-dom`, production |
| React Router | 7.18.7 | `client/node_modules/react-router`, production |

### Complete backend test suite and MongoDB Memory Server

Command:

```powershell
Set-Location D:\IncidentIQ
npm test
```

Exit code **0**. Jest reported **10 suites passed, 103 tests passed, 0 failed, 0 skipped**. The test setup calls `MongoMemoryServer.create()` and the database-backed suites use that setup; the suite completed successfully with the currently installed `mongodb-memory-server@10.4.3` and its `mongodb@6.22.0` driver. The existing test count is unchanged from the prior verified run. A search of the test files found no `.skip()` or `.todo()` calls. This confirms the memory-server compatibility failure is resolved without weakening or skipping tests.

### Frontend tests and production build

```powershell
npm --prefix D:\IncidentIQ\client test
```

Exit code **0**; **5 passed, 0 failed, 0 skipped**.

```powershell
npm --prefix D:\IncidentIQ\client run build
```

Exit code **0**; Vite production build succeeded. Vite emitted a non-blocking warning that the minified JavaScript chunk is larger than 500 kB.

### Additional development-dependency audit

To distinguish the development-only MongoDB copy from the production audit result, the full backend dependency tree was also audited:

```powershell
npm --prefix D:\IncidentIQ\server audit --json
```

Exit code **1**. Its JSON reported `metadata.vulnerabilities` as `{"info":0,"low":0,"moderate":18,"high":0,"critical":3,"total":21}`. These are vulnerable package entries in the development dependency graph; the two distinct advisory records found were:

| Severity | Advisory | Affected development dependency path |
|---|---|---|
| Critical | [GHSA-qmhq-mh7j-xr7c](https://github.com/advisories/GHSA-qmhq-mh7j-xr7c) — MongoDB Node.js driver SRV validation can redirect database traffic outside the expected domain; affected range `>=3.3.3 <7.8.0` | `mongodb-memory-server@10.4.3` → `mongodb-memory-server-core@10.4.3` → `mongodb@6.22.0` |
| Moderate | [GHSA-c6wh-w8c3-cv3g](https://github.com/advisories/GHSA-c6wh-w8c3-cv3g) — Glob absolute `ignore` pattern bypass; affected range `<=14.0.5` | Development test tooling through Jest → `glob@7.2.3` |

These are not included by the specifically requested `--omit=dev` production audits. They are reported separately so the clean production audit result is not mistaken for a clean full development dependency tree. No dependency changes were made in this verification.

### Exact version-inspection commands

```powershell
npm --prefix D:\IncidentIQ\server ls --all mongoose mongodb zod
npm --prefix D:\IncidentIQ\client ls --all react-router react-router-dom
```

The outputs confirmed all installed copies and paths listed above. The corresponding `server/package-lock.json` and `client/package-lock.json` entries matched those installed versions.

### Blocked checks and result

No requested check was blocked. Backend test data ran through MongoDB Memory Server; no external or persistent database was accessed. Production audits, both test suites, and the frontend build completed. The only outstanding security advisories identified in this final verification are in the backend development dependency graph, as detailed above.
