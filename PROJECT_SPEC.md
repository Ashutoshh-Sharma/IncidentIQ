# IncidentIQ — Product & Engineering Specification

**Document Status:** Draft for Team Lead / Stakeholder Review  
**Product:** IncidentIQ — Production Incident Investigation and Correlation Platform  
**Stack:** MongoDB + Mongoose, Express.js, React (Vite) + Tailwind CSS, Node.js, Jest + Supertest  
**Delivery Window:** 72 Hours (Assessment Build)

---

## 1. Problem Statement

During production outages and service degradations, engineering teams are flooded with fragmented signals across services—HTTP 5xx spikes, database connection timeouts, latency anomalies, container restarts, and recent deployment events. Because these signals arrive independently across multiple services without shared context, on-call engineers spend critical Mean Time to Resolution (MTTR) minutes manually searching timestamps, reconstructing what changed before the failure, and guessing whether a symptom is a primary cause or a downstream cascade.

**IncidentIQ** solves this by acting as a deterministic **incident correlation and investigation engine**: it ingests raw application events, normalizes them into a canonical format, groups related signals into unified incidents, constructs a causal investigation timeline, and evaluates transparent deterministic rules to surface probable root causes backed by verifiable evidence—while explicitly refusing to claim a root cause is confirmed when evidence is insufficient.

---

## 2. Target Users

| Persona | Primary Need | How IncidentIQ Helps |
|---|---|---|
| **On-Call Backend / SRE Engineer** (Primary) | Rapidly triage an active outage, separate root cause from noisy cascade symptoms, and verify what changed right before failures began. | Correlates noisy events into a single incident, highlights preceding deploy/infra changes on a unified timeline, and ranks rule-based hypotheses with exact supporting events. |
| **Incident Commander / Tech Lead** (Secondary) | Track blast radius (affected services), current investigation status, confidence in root cause assessment, and investigation progress. | Displays affected service footprint, investigation state transitions, confidence tiers, and investigator notes in one workspace. |
| **Engineering Reviewer / Evaluator** (Assessment Context) | Validate system correctness, correlation determinism, input validation, error handling, and test coverage without needing external cloud infrastructure. | Provides realistic built-in failure scenario simulations (including ambiguous cases) that run through the live ingestion pipeline. |

---

## 3. User Workflows

### Workflow 1: Simulated Outage Ingestion & Automated Correlation
1. Engineer (or evaluator) triggers a realistic production failure scenario (e.g., *Bad Checkout Deployment* or *Postgres Connection Pool Exhaustion*) from the **Scenario Simulator**, or posts raw events via `POST /api/events` / `POST /api/events/batch`.
2. Backend validates each payload, normalizes fields into a canonical `Event`, computes a deduplication `fingerprint`, and runs the **Correlation Engine**.
3. Related events (matching `traceId`, `correlationKey`, or downstream/upstream topology within an active time window) are grouped into one `Incident` instead of spawning dozens of isolated alerts.
4. The **Root Cause Inference Engine** evaluates the incident's event set and attaches ranked hypotheses with confidence scores and explicit supporting evidence IDs.

### Workflow 2: Incident Triage & Investigation
1. On-call engineer opens the **Incident Queue**, sorted by severity and most recent activity, and sees active incidents with their blast radius, event count, and current root cause confidence tier (`Insufficient Evidence`, `Possible`, `Probable`, or `Confirmed`).
2. Engineer opens an incident to enter the **Investigation Workspace**.
3. Engineer inspects the **Correlated Timeline**—filtering by service, severity, or category—to see preceding change events (`deploy`, `config_change`) alongside symptom cascades (`error`, `latency_spike`).
4. Clicking any supporting evidence reference in the **Root Cause Panel** highlights and scrolls to the corresponding event in the timeline, allowing inspection of normalized attributes and raw payload context.

### Workflow 3: Evidence Verification & Root Cause Confirmation
1. Engineer transitions the incident from `open` → `investigating`, records observations as investigation notes, and reviews the top hypothesis along with any **missing signals** or **counter-evidence**.
2. If the incident is an ambiguous spike with insufficient corroborating signals (e.g., isolated 5xx errors with no deploy, dependency failure, or resource saturation event), IncidentIQ reports `Insufficient Evidence` and **blocks root cause confirmation**.
3. Once sufficient multi-signal evidence is present and verified, the engineer confirms the root cause (`POST /api/incidents/:id/root-cause/confirm`), transitions the incident to `mitigated` and then `resolved`, and records resolution notes.

---

## 4. Product Scope and Non-Goals

### In Scope (72-Hour Build)
- Event ingestion API (single & batch) with strict schema validation and normalization.
- Deterministic event correlation into incidents (key-based, topology-aware, and time-windowed) plus repeat-noise aggregation.
- Chronological, filterable incident investigation timeline with causal role tagging.
- Deterministic, rule-based root cause inference engine with confidence scoring, supporting evidence links, and missing-signal reporting.
- Strict evidence threshold enforcement (system never claims `confirmed` without sufficient multi-signal evidence).
- Incident lifecycle management (`open` → `investigating` → `mitigated` → `resolved`), notes, and root cause confirmation/dismissal.
- Built-in realistic application event simulator (5 curated production scenarios) feeding the real pipeline.
- Automated unit and integration tests (Jest + Supertest).

### Explicit Non-Goals (Out of Scope)
- **No fake cloud integrations:** No mock AWS CloudWatch/Datadog OAuth screens, webhook marketplaces, or pretend live Kubernetes cluster scrapers.
- **No LLM / AI root cause guessing:** All correlation and root cause inference must be 100% deterministic, reproducible, and rule-based.
- **No generic CRUD dashboard:** No arbitrary "Create/Edit/Delete Incident" forms, user-profile management, billing, or marketing charts.
- **No multi-tenant auth / RBAC system:** Authentication is out of scope for the 72-hour assessment; investigator attribution uses a lightweight `actor` string (defaulting to `"oncall-engineer"`).
- **No streaming infrastructure (Kafka/Redis Streams):** Ingestion runs synchronously via REST + MongoDB for operational simplicity and deterministic testing within 72 hours.
- **No real-time WebSockets:** Clean manual refresh and post-action state updates (or optional lightweight polling) are sufficient and avoid socket complexity.

---

## 5. Functional Requirements

| ID | Requirement | Rationale |
|---|---|---|
| **FR-1** | **Validate & Normalize Events:** Accept raw application events (`POST /api/events`, `POST /api/events/batch`), reject malformed payloads with structured `400` errors, and map valid inputs into a canonical `Event` schema. | Ensures downstream correlation and rules operate on clean, consistent data. |
| **FR-2** | **Deterministic Correlation:** Automatically assign every ingested event to an existing active `Incident` or create a new `Incident` based on deterministic matching rules (`correlationKey`, `traceId`, service dependency graph + time window). | Eliminates alert fatigue and groups cause + cascade symptoms together. |
| **FR-3** | **Repeat-Event Noise Handling:** Track repeated identical errors (`fingerprint` match within a short window on the same incident) by incrementing occurrence metadata or collapsing bursts while preserving first/last seen timestamps. | Prevents 500 identical stack traces from burying the preceding trigger event on the timeline. |
| **FR-4** | **Causal Investigation Timeline:** Return and render a chronological timeline (`GET /api/incidents/:id/timeline`) tagging events with causal roles (`trigger_candidate`, `dependency_failure`, `symptom`, `recovery_signal`). | Enables engineers to trace *what happened first* vs *what broke downstream*. |
| **FR-5** | **Deterministic Root Cause Inference:** Evaluate an incident's events against an ordered ruleset to produce ranked hypotheses (`ruleId`, `title`, `confidenceScore`, `confidenceTier`, `supportingEventIds`, `reasoning`, `missingSignals`). | Replaces guesswork with transparent, reproducible engineering logic. |
| **FR-6** | **Evidence Guardrails:** Prohibit `confirmed` root cause status—both automatically and via user confirmation—unless strict minimum evidence requirements are satisfied. | Directly prevents false certainty during ambiguous outages. |
| **FR-7** | **Incident Workflow & Notes:** Support validated status transitions (`open` → `investigating` → `mitigated` → `resolved`), audit trail recording, and investigator notes. | Supports structured incident response without turning into a generic ticket CRUD app. |
| **FR-8** | **Realistic Scenario Simulator:** Provide a scenario runner (`GET /api/simulations/scenarios`, `POST /api/simulations/run`) that generates realistic multi-service event sequences and feeds them through the standard ingestion API/service pipeline. | Enables immediate, reproducible demonstration and verification of correlation and root cause rules. |

---

## 6. Non-Functional Requirements

- **Determinism & Reproducibility:** Given the same sequence of events and timestamps, correlation and root cause inference must always produce identical incidents, scores, and hypotheses.
- **Modularity:** Strict separation of concerns across `routes` → `controllers` → `services` (`ingestionService`, `correlationService`, `rootCauseEngine`, `incidentService`, `simulationService`) → `models` → `validators`. Core correlation and inference logic must be pure/isolated enough to unit-test without HTTP overhead.
- **Data Integrity & Validation:** All API inputs validated at request boundary (using `zod` or `joi` + Mongoose schema constraints). Invalid ObjectIds, unknown enum values, or invalid state transitions must fail cleanly.
- **Performance (Assessment Scale):** Handle batches of up to 200 events in `< 1s` and incident detail/timeline queries in `< 150ms` via targeted MongoDB compound indexes.
- **Observability of Decisions:** Every correlation assignment and root cause hypothesis must store human-readable explanation metadata (`correlationReason`, `reasoning`, `missingSignals`) so engineers can audit *why* the system made a decision.

---

## 7. Core Features

1. **Event Ingestion & Normalization Pipeline** — Canonicalizes heterogeneous event inputs (logs, deploy hooks, metric anomalies, dependency errors, health checks) and enriches them with fingerprints and normalized severities/categories.
2. **Topology-Aware Correlation Engine** — Uses a defined service dependency graph (e.g., `api-gateway` → `checkout-service` → `payment-service` → `postgres-primary` / `redis-cache`) + temporal windows + trace/correlation keys to cluster cross-service failures into one incident.
3. **Investigation Timeline Workbench** — Interactive timeline with service/category/severity filters, causal role badges, and raw/normalized JSON inspection.
4. **Deterministic Root Cause Engine & Evidence Inspector** — Multi-rule evaluation engine with explicit confidence tiers, supporting evidence links, missing-signal diagnostics, and evidence-gated confirmation.
5. **Failure Scenario Simulator** — Five realistic, domain-authentic incident scenarios runnable in one click to test happy-path root cause detection, multi-service cascades, and insufficient-evidence edge cases.

---

## 8. Database Entity Definitions

To stay lean and avoid over-engineering within 72 hours, persistence uses **exactly two core MongoDB collections** (`Incident` and `Event`), while the service dependency topology and deterministic inference rules live as versioned, unit-tested domain modules in the backend codebase.

### 8.1 `Incident` Collection (`incidents`)

| Field | Type | Constraints / Notes |
|---|---|---|
| `_id` | `ObjectId` | Primary key |
| `title` | `String` | Required, max 160 chars (auto-generated from `primaryService` + dominant failure pattern) |
| `status` | `String` | Enum: `open`, `investigating`, `mitigated`, `resolved` (default: `open`) |
| `severity` | `String` | Enum: `sev1`, `sev2`, `sev3`, `sev4` (dynamically escalates if higher-severity events correlate in; never auto-downgrades) |
| `environment` | `String` | Enum: `production`, `staging`, `sandbox` (required) |
| `simulationRunId` | `String \| null` | Nullable (`default: null`); isolates simulated scenario runs from other runs and genuine non-simulator events (`null`) |
| `primaryService` | `String` | Required, indexed; set to the initiating failure event's `service` at incident creation |
| `affectedServices` | `[String]` | Deduplicated list of all services with correlated events (including retroactively linked triggers) |
| `correlationKeys` | `[String]` | Namespaced correlation tokens (e.g., `trace:production:tr-9081a`, `key:production:release-v2.14.0`) for collision-free matching |
| `startedAt` | `Date` | Earliest `occurredAt` across all correlated events (updated if retroactive/out-of-order events precede current `startedAt`) |
| `lastEventAt` | `Date` | Latest `occurredAt` across all correlated events |
| `resolvedAt` | `Date \| null` | Nullable (default `null`); set when transitioning to `resolved`, cleared to `null` on explicit reopen |
| `eventCount` | `Number` | Total logical events correlated (sum of `occurrenceCount` across linked `Event` docs) |
| `uniqueEventCount` | `Number` | Count of distinct `Event` documents linked to this incident |
| `rootCauseAssessment` | `Object` | Embedded assessment subdocument (see below) |
| `notes` | `[Object]` | Embedded `{ author, body, createdAt }` investigation notes (`body` max 2000 chars) |
| `statusHistory` | `[Object]` | Embedded `{ fromStatus, toStatus, changedBy, reason, changedAt }` audit trail |
| `createdAt` / `updatedAt` | `Date` | Managed by Mongoose `timestamps: true` |

**`rootCauseAssessment` Subdocument:**
- `status`: Enum `insufficient_evidence` | `possible` | `probable` | `confirmed` (default: `insufficient_evidence`)
- `primaryHypothesisId`: `String | null` (`ruleId` of top active non-dismissed hypothesis, or locked confirmed `ruleId`)
- `hypotheses`: Array of:
  - `ruleId`: `String` (e.g., `BAD_DEPLOYMENT`, `DB_POOL_EXHAUSTION`)
  - `title`: `String`
  - `suspectedService`: `String`
  - `confidenceScore`: `Number` (0–100, clamped to rule cap and independence cap)
  - `confidenceTier`: `insufficient_evidence` | `possible` | `probable`
  - `summary`: `String` (human-readable explanation including positive signals and penalties)
  - `supportingEventIds`: `[ObjectId]` (refs `Event`, deduplicated)
  - `uniqueFingerprints`: `[String]` (distinct `Event.fingerprint` values among `supportingEventIds`)
  - `independentSignalCount`: `Number` (count of independent evidence signals; see Section 12.2)
  - `evidenceSignals`: `[String]` (e.g., `["preceding_deploy_same_service", "post_deploy_error_cascade"]`)
  - `missingSignals`: `[String]` (e.g., `["no_rollback_or_recovery_observed"]`)
  - `dismissed`: `Boolean` (default `false`)
- `confirmedBy`: `String | null`
- `confirmedAt`: `Date | null`
- `confirmationNote`: `String | null`
- `hasNewCompetingEvidence`: `Boolean` (default `false`; set `true` if `status === "confirmed"` and subsequent reanalysis finds a higher-scoring non-dismissed competing rule)
- `competingHypothesisRuleId`: `String | null` (non-destructive pointer to competing hypothesis when confirmed assessment is locked)
- `evaluatedAt`: `Date`

The Incident Detail evidence panel displays three separate evidence views: the actual unique fingerprint hashes, the matched rule-signal labels (`evidenceSignals`), and the supporting Event rows (`supportingEventIds`). These are distinct counts and must not be presented as interchangeable.

**Indexes on `incidents`:**
- `{ status: 1, environment: 1, lastEventAt: -1 }` (queue filtering & active-window correlation lookup)
- `{ environment: 1, correlationKeys: 1, status: 1 }` (fast namespaced key-based correlation lookup)
- `{ affectedServices: 1, status: 1, lastEventAt: -1 }` (topology/service-window correlation)
- `{ environment: 1, simulationRunId: 1, status: 1, lastEventAt: -1 }` (run-isolated correlation lookup)

---

### 8.2 `Event` Collection (`events`)

| Field | Type | Constraints / Notes |
|---|---|---|
| `_id` | `ObjectId` | Primary key |
| `externalEventId` | `String \| null` | Optional caller-supplied idempotency ID (unique partial index per `source` when non-null string) |
| `incidentId` | `ObjectId \| null` | Ref `Incident`, **explicitly nullable** (`required: false`, `default: null`), indexed. Unattached baseline `deploy` / `config_change` / `info` events remain `null` until retroactively linked (Section 11) |
| `source` | `String` | Required, max 64 chars (e.g., `app-logger`, `ci-cd`, `db-monitor`, `api-gateway`, `simulator`) |
| `service` | `String` | Required, normalized lowercase slug, max 64 chars (e.g., `checkout-service`) |
| `environment` | `String` | Enum: `production`, `staging`, `sandbox` (required) |
| `category` | `String` | Enum: `error`, `deploy`, `config_change`, `metric_anomaly`, `dependency`, `infra`, `recovery` |
| `severity` | `String` | Enum: `critical`, `high`, `medium`, `low`, `info` |
| `eventType` | `String` | Specific normalized event code, max 80 chars (e.g., `http_5xx_burst`, `db_pool_exhausted`, `deploy_completed`) |
| `message` | `String` | Required, max 1000 chars |
| `occurredAt` | `Date` | Required; timestamp when event occurred in the application |
| `ingestedAt` | `Date` | Timestamp when IncidentIQ received the event |
| `traceId` | `String \| null` | Optional raw distributed trace ID (3–128 chars) |
| `correlationKey` | `String \| null` | Optional raw explicit correlation key (3–128 chars) |
| `namespacedTraceId` | `String \| null` | Canonical `trace:${environment}:${traceId}` stored for collision-safe matching |
| `namespacedCorrelationKey` | `String \| null` | Canonical `key:${environment}:${correlationKey}` stored for collision-safe matching |
| `deploymentId` | `String \| null` | Optional release/commit identifier |
| `simulationRunId` | `String \| null` | Nullable (`default: null`); populated for simulated events to isolate correlation and retroactive linking per run |
| `fingerprint` | `String` | Deterministic 16-char hex SHA-256 of `environment\|service\|eventType\|normalizedMessagePattern` |
| `causalRole` | `String` | Enum: `trigger_candidate`, `dependency_failure`, `symptom`, `recovery_signal`, `context` |
| `correlationReason` | `String` | Explains *why* this event joined its incident or remained unattached |
| `occurrenceCount` | `Number` | Default `1`, integer $\ge 1$; incremented atomically when identical repeat errors collapse within 2-minute window |
| `lastSeenAt` | `Date` | Initialized to `occurredAt`; updated via `$max` when repeat occurrences collapse |
| `attributes` | `Schema.Types.Mixed` | Normalized structured metadata (serialized JSON $\le 16\text{ KB}$) |
| `rawPayload` | `Schema.Types.Mixed` | Preserved original input payload for auditability (serialized JSON $\le 32\text{ KB}$) |

**Indexes on `events`:**
- `{ incidentId: 1, occurredAt: 1 }` (timeline retrieval)
- `{ incidentId: 1, fingerprint: 1, lastSeenAt: -1 }` (concurrency-safe repeat-noise collapsing)
- `{ environment: 1, incidentId: 1, causalRole: 1, occurredAt: -1 }` (fast lookup of unattached `incidentId: null` `trigger_candidate` events for retroactive linking)
- `{ service: 1, environment: 1, occurredAt: -1 }` (service history queries)
- `{ simulationRunId: 1, environment: 1, occurredAt: -1 }` (simulation run isolation and cleanup)
- `{ source: 1, externalEventId: 1 }` with `unique: true` and `partialFilterExpression: { externalEventId: { $type: "string" } }` (concurrency-safe idempotency against retries without colliding on `null`)

---

## 9. API Requirements

Base path: `/api` — All responses use JSON (`Content-Type: application/json`). Global JSON body limit: `1mb`.

| Method & Endpoint | Purpose | Request / Query Params | Success Response |
|---|---|---|---|
| `GET /api/health` | Service & DB readiness check | None | `200`: `{ status: "ok", db: "connected", uptimeSec }` (or `503` if DB disconnected) |
| `POST /api/events` | Ingest, normalize, correlate & analyze single event | Raw event JSON body | `201` (new event) or `200` (deduplicated/idempotent): `{ event, incident, correlationDecision }` |
| `POST /api/events/batch` | Ingest up to 200 raw events (sorted by `occurredAt` before processing) | `{ events: [...] }` (`1..200` items) | `201` (all ok) / `207` (partial failure) / `422` (all failed): `{ processedCount, deduplicatedCount, failedCount, errors: [...], affectedIncidents: [...] }` |
| `GET /api/events` | Search/filter normalized events | `incidentId` (`ObjectId` or `"null"` for unattached), `service`, `category`, `severity`, `environment`, `from`, `to`, `page` ($\ge 1$), `limit` (`1..100`, default `20`) | `200`: `{ items, pagination }` |
| `GET /api/incidents` | List incidents for triage queue | `status`, `severity`, `environment`, `service`, `search`, `sortBy`, `page` ($\ge 1$), `limit` (`1..100`, default `20`) | `200`: `{ items, summaryCounts, pagination }` |
| `GET /api/incidents/:id` | Full incident detail + root cause hypotheses + notes + history | Path `:id` (valid `ObjectId`) | `200`: `{ incident }` |
| `GET /api/incidents/:id/timeline` | Chronological correlated events for investigation | `service`, `category`, `severity`, `causalRole`, `page` ($\ge 1$), `limit` (`1..500`, default `200`) | `200`: `{ incidentId, totalEvents, timeline: [...], pagination }` |
| `PATCH /api/incidents/:id/status` | Transition incident lifecycle status (incl. reopen from `resolved` to `open`) | `{ status, actor?, reason? }` | `200`: `{ incident }` (`409` on invalid transition) |
| `POST /api/incidents/:id/notes` | Add investigator note | `{ body, author? }` (`body` `1..2000` chars) | `201`: `{ note, incident }` |
| `POST /api/incidents/:id/root-cause/confirm` | Confirm, dismiss, or unlock a hypothesis (evidence-gated) | `{ ruleId, action: "confirm" \| "dismiss" \| "unconfirm", actor?, note? }` | `200`: `{ incident }` (`422` if evidence threshold not met; `409` if already confirmed on `"confirm"`) |
| `POST /api/incidents/:id/reanalyze` | Re-run deterministic root cause engine (preserves confirmed lock) | None | `200`: `{ rootCauseAssessment }` |
| `GET /api/simulations/scenarios` | List built-in failure scenarios | None | `200`: `{ scenarios: [...] }` |
| `POST /api/simulations/run` | Execute a scenario through real ingestion pipeline | `{ scenarioId, environment? }` | `201`: `{ scenarioId, runId, ingestedCount, incidentIds, primaryIncident }` |
| `POST /api/simulations/reset` | Clear simulator-generated events and simulator-only incidents | `{ environment? }` (optional scope) | `200`: `{ deletedEvents, deletedIncidents }` |

---

## 10. Event Data Format

### 10.1 Raw Ingestion Payload Contract (Flexible Input → Strict Validation)

Incoming events may come from simulated loggers, deploy hooks, or metric monitors with minor field aliases (`timestamp` vs `occurredAt`, `level` vs `severity`, `metadata` vs `attributes`). The normalizer accepts a documented schema and enforces strict bounds:

```json
{
  "externalEventId": "sim-deploy-1042",
  "source": "ci-cd",
  "service": "Checkout-Service",
  "environment": "production",
  "category": "deploy",
  "severity": "info",
  "eventType": "deploy_completed",
  "message": "Deployed checkout-service v2.14.0 (commit a83f19c)",
  "occurredAt": "2026-12-10T10:00:00.000Z",
  "traceId": "tr-9081a",
  "correlationKey": "release-v2.14.0",
  "deploymentId": "v2.14.0",
  "attributes": {
    "version": "2.14.0",
    "previousVersion": "2.13.4",
    "commitSha": "a83f19c"
  }
}
```

### 10.2 Normalization, Bounds & Namespacing Rules
1. **Service & Environment:** `service` trimmed, lowercased, slug-validated (`^[a-z0-9][a-z0-9-_]{1,63}$`). `environment` is **required** explicitly (`production` | `staging` | `sandbox`) to prevent cross-environment misrouting.
2. **Severity Mapping:** Maps common aliases (`fatal`/`crit` → `critical`, `err`/`error` → `high`, `warn`/`warning` → `medium`, `notice` → `low`, `info`/`debug` → `info`) to canonical `["critical", "high", "medium", "low", "info"]`.
3. **Timestamp Validation:** Accepts ISO-8601 `occurredAt` (or `timestamp` alias). Rejects unparseable dates or future timestamps $> 5$ minutes ahead of server clock.
4. **Payload Bounds:** `message` `1..1000` chars; `source` `2..64` chars; `eventType` `2..80` chars; serialized `attributes` $\le 16\text{ KB}$; serialized `rawPayload` $\le 32\text{ KB}$.
5. **Correlation Key & Trace ID Namespacing:**
   - Optional `traceId` and `correlationKey` must match `^[A-Za-z0-9._:-]{3,128}$` (rejects whitespace or trivial generic strings $< 3$ chars).
   - Before storage and matching, compute namespaced tokens:
     - `namespacedTraceId = traceId ? "trace:" + environment + ":" + traceId : null`
     - `namespacedCorrelationKey = correlationKey ? "key:" + environment + ":" + correlationKey : null`
   - Only namespaced tokens are stored in `Incident.correlationKeys`, guaranteeing zero collisions across environments or between `traceId` and `correlationKey` namespaces.
6. **Causal Role Classification:** Assigned deterministically on ingestion from `(category, eventType, severity)`:
   - `deploy`, `config_change` → `trigger_candidate`
   - `infra`, `dependency`, or `metric_anomaly` on a datastore/dependency → `dependency_failure`
   - `recovery` → `recovery_signal`
   - `error`, `metric_anomaly` on user-facing/edge service → `symptom`
   - Otherwise → `context`
7. **Fingerprint Computation:** `SHA-256` (first 16 hex chars) of `${environment}|${service}|${eventType}|${normalizedMessagePattern}` (replacing UUIDs, hex IDs, IPv4 addresses, and standalone numbers with placeholders so identical failure classes share a fingerprint).

---

## 11. Event Correlation Strategy

Correlation is **100% deterministic**, evaluated against active incidents (`status` in `["open", "investigating", "mitigated"]`) in the **same `environment`** and **same `simulationRunId` isolation scope** (`simulationRunId` exact match for simulated events; `null` or missing `simulationRunId` for genuine non-simulator events). For backward compatibility, a null/missing top-level run ID alone does not make an older Event genuine: records with `source: "simulator"`, `attributes.simulated: true`, or a non-empty `attributes.simulationRunId` are treated as legacy simulator events when their top-level `simulationRunId` is absent/null. They are excluded from genuine-event Tier 0 lookups/updates and retroactive trigger linking; any Incident containing such a legacy Event is excluded from genuine-event Tier 0–3 matching and explicit attachment. Unmarked genuine records with null/missing run IDs remain eligible. This is a query-time compatibility guard and does not migrate or overwrite existing records. New simulated events continue to receive a top-level run ID (or the `simulator-unscoped` sentinel). Simulated events never correlate into real incidents or across different `simulationRunId` runs via Tiers 0–3, retroactive linking, or explicit attachment. **Resolved incidents are never matched or auto-reopened**, and **existing incidents are never automatically merged**.

### Service Dependency Topology (Domain Config)
A static directed dependency map defines upstream callers and downstream dependencies:
- `api-gateway` → `auth-service`, `checkout-service`, `catalog-service`
- `checkout-service` → `payment-service`, `inventory-service`, `postgres-primary`, `redis-cache`
- `payment-service` → `payment-gateway-external`, `postgres-primary`
- `auth-service` → `redis-cache`, `postgres-primary`

### Correlation Matching Priority & Winner Selection

1. **Tier 0 — Repeat-Noise Deduplication Check (Concurrency-Safe):**
   - Applicable only when incoming `category` is `error` or `metric_anomaly` (never collapse `deploy`, `config_change`, `dependency`, `infra`, or `recovery`).
   - Find active incident candidate(s) matching `fingerprint` within a **2-minute** window (`|occurredAt - lastSeenAt| <= 2m`) in the same `environment`.
   - Execute atomic `Event.findOneAndUpdate` on the winning active incident's matching event (`$inc: { occurrenceCount: 1 }`, `$max: { lastSeenAt: occurredAt }`) and atomic `Incident.updateOne` (`$inc: { eventCount: 1 }`, `$max: { lastEventAt: occurredAt }`). Returns immediately without adding a timeline row.

2. **Tier 1 — Namespaced Key Match (Strongest):**
   - Match active incidents whose `correlationKeys` contains incoming `namespacedTraceId` or `namespacedCorrelationKey`, within a **30-minute** window (`|occurredAt - incident.lastEventAt| <= 30m`).
   - Within Tier 1, `namespacedTraceId` match outranks `namespacedCorrelationKey`-only match.

3. **Tier 2 — Same Service Temporal Match:**
   - Match active incidents where `service` is in `incident.affectedServices` and `occurredAt` falls within `[incident.startedAt - 10m, incident.lastEventAt + 10m]`.

4. **Tier 3 — Service Topology Cascade Match (Direct Upstream/Downstream):**
   - Match active incidents within `[incident.startedAt - 10m, incident.lastEventAt + 10m]` where incoming `service` is a direct upstream caller OR direct downstream dependency of any service in `incident.affectedServices`.

5. **Deterministic Winner Selection (When Multiple Active Incidents Match Within Winning Tier):**
   - Stop at the **highest-priority tier** (Tier 1 → Tier 2 → Tier 3) that yields $\ge 1$ candidate incident. Do **not** merge competing incidents.
   - Rank candidates in that tier using the following total-order comparator:
     1. *(Tier 1 only)* `traceId` match (`true` > `false`)
     2. Smallest absolute time delta `|occurredAt - candidate.lastEventAt|` (ascending)
     3. Active status priority: `investigating` (3) > `open` (2) > `mitigated` (1)
     4. Highest incident severity: `sev1` (4) > `sev2` (3) > `sev3` (2) > `sev4` (1)
     5. Most recent `lastEventAt` (descending), then `_id` (ascending)
   - Attach the event to the single top-ranked incident and record `correlationReason` including tier, match signal, time delta, and candidate count.

6. **Unattached Baseline Events vs. New Incident Creation + Retroactive Trigger Linking:**
   - **Non-failure baseline events** (`deploy`, `config_change`, `recovery` with no active incident match, or `info`/`low` non-error context events) do **not** open a new `Incident`. They are persisted with `incidentId: null` and `correlationReason: "Unattached baseline event (no active incident at ingestion)"`.
   - **Failure-qualifying events** (`severity` in `["medium", "high", "critical"]` OR `category` in `["error", "metric_anomaly", "dependency", "infra"]`) with no active match **create a new `Incident`** (`primaryService: event.service`).
   - **Retroactive Trigger Linking (Concurrency-Safe):**
     - Immediately upon creating the new `Incident`, query unattached `trigger_candidate` events (`incidentId: null`, `environment`, `category` in `["deploy", "config_change"]`, `occurredAt` within `[event.occurredAt - 15m, event.occurredAt]`) where `candidate.service` equals `event.service` or is a direct upstream/downstream topology neighbor.
     - Claim them atomically with `Event.updateMany({ _id: { $in: candidateIds }, incidentId: null }, { $set: { incidentId: newIncident._id, correlationReason: "Retroactively linked preceding trigger_candidate within 15m of incident creation" } })`.
     - **Effects on the new `Incident`:** Re-query events actually assigned `incidentId: newIncident._id`, then update:
       - `startedAt` = `min(occurredAt)` across all linked events (pulling incident start back to the earliest linked deploy/config change)
       - `lastEventAt` = `max(occurredAt)`
       - `affectedServices` = deduplicated union of all linked `Event.service` values (`primaryService` remains the initiating failure service)
       - `correlationKeys` = union of all non-null `namespacedTraceId` / `namespacedCorrelationKey` values
       - `uniqueEventCount` = count of attached `Event` docs; `eventCount` = sum of `occurrenceCount`
     - Run `rootCauseEngine` **after** retroactive linking completes so initial hypotheses immediately evaluate the linked triggers.

7. **Out-of-Order / Late-Arriving Event Updates:**
   - When an event joins an existing active incident (Tiers 1–3), atomically update `startedAt = min(startedAt, occurredAt)`, `lastEventAt = max(lastEventAt, occurredAt)`, `$addToSet` on `affectedServices` and `correlationKeys`, `$inc` on `uniqueEventCount` and `eventCount`, escalate `severity` if event maps to a higher severity, and trigger `rootCauseEngine` reassessment (respecting confirmed-assessment immutability).

---

## 12. Root Cause Inference Strategy

Root cause inference runs deterministically on incident creation (after retroactive linking), on new non-duplicate event attachment (or once per touched incident at the end of a batch), and on `POST /api/incidents/:id/reanalyze`.

### 12.1 Deterministic Ruleset & Exact Scoring Formulas (V1)

All scores are integers clamped to `[0, ruleCap]`. If a rule's **Prerequisite** is not met, it is omitted (score `0`).

#### Rule 1: `BAD_DEPLOYMENT` (Cap: `92`)
- **Prerequisite:** $\ge 1$ `trigger_candidate` (`deploy` or `config_change`) on service $S$ (or direct dependency of $S$) whose `occurredAt` precedes the incident's earliest symptom (`T_symptom`) by `0–15 minutes`.
- **Positive Signals:**
  - `+35`: Preceding `deploy`/`config_change` is on the **exact** failing service $S$ (else `+25` if on a direct dependency of $S$).
  - `+15`: Tight temporal proximity (`0 <= T_symptom - T_deploy <= 5 minutes`).
  - `+25`: $\ge 1$ symptom event (`error` / `http_5xx_burst` / `latency_p99_spike`) on $S$ or direct upstream caller.
  - `+10`: Quantitative/high severity (`attributes.errorRatePct >= 5` OR symptom `severity` in `["high", "critical"]`).
  - `+7`: Explicit `deploymentId` or `namespacedCorrelationKey` shared between deploy and symptom events, OR rollback/crash loop event present.
- **Penalties:**
  - `-15`: Competing primary datastore or cache failure (`db_pool_exhausted`, `cache_disconnected`) present on an independent path (`missingSignals`: `"competing_infra_failure_present"`).
  - `-10`: No quantitative metric (`errorRatePct` and `p99LatencyMs` absent) (`missingSignals`: `"no_quantitative_error_or_latency_metric"`).
- **Informational Missing Signals:** Add `"no_rollback_or_recovery_observed"` if no `recovery_signal` exists.

#### Rule 2: `DB_POOL_EXHAUSTION` (Cap: `95`)
- **Prerequisite:** $\ge 1$ datastore saturation event (`eventType === "db_pool_exhausted"` OR (`service` is a datastore like `postgres-primary` AND (`attributes.poolActive / attributes.poolMax >= 0.90` OR `category` in `["infra", "metric_anomaly"]` indicating connection saturation))).
- **Positive Signals:**
  - `+40`: Primary datastore saturation event (`db_pool_exhausted` or `poolActive / poolMax >= 0.90`).
  - `+25`: Correlated timeout/5xx symptom on $\ge 1$ direct dependent service (`checkout-service`, `payment-service`, `auth-service`) within `[-2m, +10m]` of datastore signal.
  - `+15`: Multi-service blast radius ($\ge 2$ distinct dependent services affected).
  - `+10`: Severe saturation (`poolActive / poolMax >= 0.98` OR `attributes.queuedConnections > 0` OR `severity === "critical"`).
  - `+5`: Caller timeout detail (`attributes.dbWaitMs >= 1000` or query timeout event).
- **Penalties:**
  - `-15`: Datastore saturation occurred $> 2$ minutes **after** earliest caller 5xx burst (`missingSignals`: `"datastore_saturation_lagged_caller_errors"`).
- **No-Cascade Guard:** If no dependent caller symptom exists, cap score at `39` (`insufficient_evidence`) and add `"no_downstream_caller_timeout_or_5xx_observed"`.

#### Rule 3: `DOWNSTREAM_DEPENDENCY_OUTAGE` (Cap: `90`)
- **Prerequisite:** $\ge 1$ dependency failure event (`category === "dependency"` OR `eventType` in `["upstream_timeout", "circuit_breaker_open", "dependency_5xx"]` OR `high`/`critical` failure on `payment-gateway-external` / `payment-service`).
- **Positive Signals:**
  - `+35`: Dependency failure signal (`upstream_timeout`, `circuit_breaker_open`, or HTTP `502`/`503`/`504`).
  - `+25`: Direct upstream caller error cascade (`http_5xx_burst` / `error`) within `[-1m, +10m]`.
  - `+15`: Circuit breaker tripped (`eventType === "circuit_breaker_open"` OR `attributes.circuitState === "open"`).
  - `+10`: Elevated timeout/status severity (`attributes.timeoutPct >= 10` OR `attributes.httpStatus` in `[502, 503, 504]`).
  - `+5`: Shared `namespacedTraceId` or `attributes.targetService` linking caller and dependency.
- **Penalties:**
  - `-15`: Preceding `deploy`/`config_change` on the caller within 15m (`missingSignals`: `"recent_caller_deployment_may_be_confounder"`).
- **No-Cascade Guard:** If no upstream caller cascade exists, cap score at `39` (`insufficient_evidence`) and add `"no_upstream_caller_error_cascade"`.

#### Rule 4: `CACHE_FAILURE_OR_STAMPEDE` (Cap: `88`)
- **Prerequisite:** $\ge 1$ cache failure/anomaly on `redis-cache` (`eventType` in `["cache_disconnected", "cache_eviction_spike", "cache_timeout", "cache_hit_ratio_drop"]` OR `attributes.cacheHitRatio < 0.50`).
- **Positive Signals:**
  - `+35`: Cache failure or hit-ratio collapse.
  - `+25`: Dependent caller latency/error cascade (`latency_p99_spike` or `http_5xx_burst` on `auth-service` or `checkout-service`).
  - `+18`: Secondary database stampede signal on `postgres-primary` (`db_load_spike`, `db_latency_spike`, or `poolActive / poolMax >= 0.75`).
  - `+10`: Severe latency surge (`attributes.p99LatencyMs >= 1000` OR `attributes.latencyMultiplier >= 3`).
- **Penalties:**
  - `-15`: `postgres-primary` saturation preceded the cache event by $> 2$ minutes (`missingSignals`: `"db_degradation_preceded_cache_anomaly"`).
- **No-Cascade Guard:** If neither caller cascade nor DB stampede signal exists, cap score at `39` (`insufficient_evidence`) and add `"no_downstream_latency_or_db_stampede_signal"`.

#### Rule 5: `TRAFFIC_SURGE_RATE_LIMIT` (Cap: `85`)
- **Prerequisite:** $\ge 1$ edge traffic/rate-limit anomaly on `api-gateway` (`eventType` in `["traffic_spike", "rate_limit_exceeded"]` OR `attributes.httpStatus === 429` OR `attributes.rpsMultiplier >= 2.5`).
- **Positive Signals:**
  - `+35`: Edge traffic spike or `429` burst on `api-gateway`.
  - `+25`: Downstream service saturation (`latency_p99_spike` or `http_5xx_burst` on backend service within `[0, +10m]`).
  - `+15`: High volume confirmation (`attributes.rpsMultiplier >= 3` OR `attributes.rateLimitedCount >= 100`).
  - `+10`: Clean isolation bonus (no competing preceding `deploy`, `config_change`, or primary DB/cache infra failure).
- **Penalties:**
  - `-25`: Competing preceding `deploy`/`config_change` or primary DB/cache failure present (`missingSignals`: `"competing_deploy_or_infra_failure_detected"`).
- **No-Cascade Guard:** If no downstream saturation exists, cap score at `39` (`insufficient_evidence`) and add `"no_downstream_service_saturation_observed"`.

---

### 12.2 Independent Evidence Enforcement & Confidence Tiers

**Independent Evidence Counting (Anti-Inflation Rule):**
- Repeat occurrences collapsed into `occurrenceCount > 1` on one `Event` document count as **1** event and **1** fingerprint.
- Multiple separate `Event` documents sharing the **same `fingerprint`** (e.g., identical errors arriving > 2 minutes apart) count as **1** independent signal—they **never** satisfy multi-signal confirmation on their own.
- For each hypothesis, compute:
  1. `uniqueFingerprints`: set of distinct `Event.fingerprint` values across `supportingEventIds`.
  2. `independentSignalCount`: number of distinct `(causalRole, service, fingerprintGroup)` evidence signals, further requiring that **`uniqueFingerprints.length >= 2` AND at least 2 distinct signal roles/categories** (e.g., `trigger_candidate`/`dependency_failure` + `symptom`, or failure signals across 2 distinct services on a dependency edge) to pass the **Independence Gate**.

| Score Range | Tier | Meaning & Guardrail Behavior |
|---|---|---|
| **0 – 39** (or fails Independence Gate) | `insufficient_evidence` | **Mandatory cap (`<= 39`) whenever `uniqueFingerprints.length < 2` or single-signal-only.** E.g., isolated 5xx errors (even with `occurrenceCount: 100` or repeated identical events) remain `insufficient_evidence` with `missingSignals` populated. |
| **40 – 64** | `possible` | Multi-fingerprint weak match (e.g., penalized by competing confounders or weak timing). Cannot be confirmed. |
| **65 – 95** | `probable` | Strong multi-signal deterministic match passing the Independence Gate (`confidenceScore >= 65` AND `uniqueFingerprints.length >= 2` AND $\ge 2$ distinct signal roles/services). Eligible for engineer confirmation. |
| **Confirmed** (`status: "confirmed"`) | `confirmed` | **NEVER set automatically by the rule engine.** Only set via `POST /api/incidents/:id/root-cause/confirm` (`action: "confirm"`) after server-side re-verification of stored `Event` docs confirming the Independence Gate and `confidenceScore >= 65`. |

> [!IMPORTANT]
> **Guardrail Guarantee:** Attempting to confirm a hypothesis whose `confidenceScore < 65` or failing the Independence Gate (`uniqueFingerprints.length < 2` or $< 2$ distinct signal roles/services) returns `HTTP 422 Unprocessable Entity` with code `INSUFFICIENT_EVIDENCE_FOR_CONFIRMATION`.

### 12.3 Confirmed Assessment Protection & Reanalysis Behavior
- Once `incident.rootCauseAssessment.status === "confirmed"`:
  - `status` (`"confirmed"`), `primaryHypothesisId`, `confirmedBy`, `confirmedAt`, and `confirmationNote` are **locked**.
  - Subsequent event ingestion and `POST /api/incidents/:id/reanalyze` **recompute** the `hypotheses` array (updating scores, `supportingEventIds`, and `missingSignals` while preserving `dismissed` flags per `ruleId`), **without** overwriting `status`, `primaryHypothesisId`, or confirmation metadata.
  - If a non-dismissed competing rule now scores strictly higher than the locked confirmed hypothesis, the engine sets `hasNewCompetingEvidence = true` and `competingHypothesisRuleId = topCompeting.ruleId` so investigators are alerted non-destructively.
  - Sending `action: "confirm"` while already `confirmed` returns `409 Conflict` (`ROOT_CAUSE_ALREADY_CONFIRMED`). Investigators must explicitly invoke `action: "unconfirm"` (logged in `notes` / `statusHistory`) before confirming a different hypothesis.

---

## 13. Error Handling Strategy

All backend errors flow through centralized Express error-handling middleware (`errorHandler.js`) returning a consistent JSON envelope:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Invalid event payload",
    "details": [
      { "field": "occurredAt", "issue": "Must be a valid ISO-8601 timestamp not > 5m in the future" }
    ],
    "requestId": "req-7f3a9c"
  }
}
```

### Error Categories & HTTP Status Mapping
- **Request Validation Errors (`400 Bad Request` / `VALIDATION_ERROR`):** Missing required fields, invalid enums, malformed JSON (`SyntaxError` from `express.json()`), invalid pagination bounds (`page < 1` or `limit > 100` / `> 500` on timeline), batch size `0` or `> 200`, invalid Mongo `ObjectId` route params (`INVALID_ID`).
- **Payload Too Large (`413 Payload Too Large` / `PAYLOAD_TOO_LARGE`):** Request body exceeding `1mb` or `attributes`/`rawPayload` exceeding field limits (`400` / `413`).
- **Not Found (`404 Not Found` / `RESOURCE_NOT_FOUND`):** Non-existent incident or scenario ID.
- **State & Business Rule Conflicts (`409 Conflict` / `INVALID_STATE_TRANSITION` / `ROOT_CAUSE_ALREADY_CONFIRMED`):** Invalid incident state transition (e.g., `resolved` → `investigating` without reopening to `open`), or attempting to overwrite an already-confirmed root cause without `unconfirm`.
- **Evidence Guardrail Violations (`422 Unprocessable Entity` / `INSUFFICIENT_EVIDENCE_FOR_CONFIRMATION`):** Attempting to confirm a hypothesis without meeting `confidenceScore >= 65` and the Independence Gate (`uniqueFingerprints >= 2` and $\ge 2$ distinct signal roles/services); or a batch where 100% of items failed.
- **Database / Unexpected Errors (`500` / `503`):** Mongoose connection failures return `503` on `/health`; duplicate key `E11000` on `(source, externalEventId)` is caught and handled idempotently (`200`); unexpected runtime errors are logged server-side with `requestId` and return sanitized `500 INTERNAL_ERROR`.
- **Frontend Resilience:** React error boundaries + explicit loading/empty/error states for every API call; user-friendly display of `422`/`409`/`400` domain guardrails.

### Batch Ingestion Partial-Failure & Consistency Semantics (`POST /api/events/batch`)
- **Pre-validation:** Every item in `events` (`1..200`) is validated upfront against the `zod` schema, preserving `inputIndex`. Invalid items are collected in `errors: [{ index, externalEventId, code, message, details }]`.
- **Deterministic Ordering:** Valid items are sorted by `(occurredAt asc, inputIndex asc)` before ingestion so causal triggers precede symptoms even if submitted out of order.
- **Per-Item Durability (No Replica-Set Requirement):** Each valid item runs sequentially through the single-event correlation/persistence pipeline using atomic single-document MongoDB operations (`findOneAndUpdate`, `$inc`, `$max`, `$addToSet`, and conditional `updateMany` on `incidentId: null`). We intentionally do **not** require multi-document MongoDB transactions so the app runs reliably on standalone local `mongod` assessment setups. If an unexpected per-item DB error occurs, it is recorded in `errors` without rolling back previously committed items.
- **Deferred Batch Reanalysis:** `rootCauseEngine` runs **once per touched `Incident`** after all valid batch items are attached, ensuring identical deterministic output without redundant intermediate re-evaluations.
- **HTTP Statuses:** `400` (invalid batch envelope), `201` (all succeeded), `207 Multi-Status` (partial success: $\ge 1$ processed/deduplicated and $\ge 1$ failed), `422` (all items failed).

### Incident Lifecycle & Post-Resolution Behavior
- **Allowed Transitions:**
  - `open` → `investigating` | `mitigated` | `resolved`
  - `investigating` → `open` | `mitigated` | `resolved`
  - `mitigated` → `investigating` | `resolved`
  - `resolved` → `open` (**explicit reopen only**; sets `resolvedAt = null` and logs audit entry; `resolved` → `investigating`/`mitigated` returns `409`)
- **Post-Resolution Event Behavior:** Resolved incidents are excluded from active correlation (Tiers 0–3). New matching errors arriving after resolution open a **new `Incident`** (representing a recurrence) while keeping resolved incident timelines and MTTR (`resolvedAt - startedAt`) immutable. Idempotent retries of an already-stored `externalEventId` still return the original `Event` and its `Incident` (`200`).

---

## 14. Testing Strategy

Testing uses **Jest + Supertest** against an isolated test MongoDB database (`mongodb-memory-server` or dedicated test DB URI so tests are deterministic and leave dev data untouched).

### 14.1 Unit Tests (Pure Domain Logic — Fast, High Coverage)
1. **Event Normalizer & Fingerprinter:** Alias normalization, UUID/number stripping in fingerprints, timestamp bounds validation, payload size bounds, and `namespacedTraceId`/`namespacedCorrelationKey` formatting.
2. **Correlation Engine:**
   - Nullable `incidentId: null` persistence for standalone `deploy` events.
   - Exact namespaced key/trace matching within 30m window vs outside window (creates separate incident), and environment isolation (`staging` never correlates into `production`).
   - Topology cascade matching (`postgres-primary` ↔ `checkout-service`).
   - Deterministic multi-incident winner selection (Tier priority → traceId → smallest time delta → status → severity → `lastEventAt` → `_id`) without merging incidents.
   - Retroactive linking of unattached `deploy` events within 15m and exact updates to `startedAt`, `affectedServices`, `uniqueEventCount`, and `eventCount`.
   - Repeat-noise deduplication (`occurrenceCount` increments atomically; `deploy` events never collapsed).
3. **Root Cause Inference Engine:**
   - Exact arithmetic verification for all 5 deterministic rules (prerequisites, positive bonuses, penalties, caps).
   - Timing sensitivity (deploy *after* outage does **not** trigger `BAD_DEPLOYMENT`).
   - **Independence Gate:** 50 collapsed occurrences (`occurrenceCount: 50`) OR 3 separate `Event` docs with the **same fingerprint** are capped at `<= 39` (`insufficient_evidence`).
   - Confirmed assessment protection (`reanalyze` preserves `confirmed` status/metadata and flags `hasNewCompetingEvidence` when applicable).

### 14.2 API Integration Tests (Supertest + Express + Mongoose)
1. `POST /api/events` & `POST /api/events/batch`:
   - Valid ingestion, malformed payload `400`, payload limit `413`, pagination bounds `400`, concurrency-safe idempotency (`externalEventId` duplicate returns `200`).
   - Batch partial-failure (`207`), all-fail (`422`), chronological sorting, and deferred per-incident reanalysis.
2. `GET /api/incidents` & `GET /api/incidents/:id/timeline`: Filtering, pagination bounds, causal ordering, affected services accuracy.
3. `PATCH /api/incidents/:id/status`: Valid transitions succeed; `resolved` → `investigating` returns `409`; `resolved` → `open` succeeds and clears `resolvedAt`; new matching events after `resolved` open a new incident rather than mutating the resolved one.
4. `POST /api/incidents/:id/root-cause/confirm`: Succeeds (`200`) for `probable` multi-signal hypothesis; rejected (`422`) when evidence is insufficient or repeats share one fingerprint; second `confirm` returns `409` unless `unconfirm` is called first.
5. `POST /api/simulations/run` & `POST /api/simulations/reset`: Repeatability (running same scenario twice with reset or across environments produces deterministic expected outcomes), `runId`-namespaced keys, and `reset` removes simulator data cleanly.

---

## 15. Acceptance Criteria

The 72-hour build is accepted when **all** of the following hold:
1. **End-to-End Ingestion & Correlation:** Posting realistic multi-service raw events creates a single correlated `Incident` with accurate `affectedServices`, `severity`, `startedAt` (including retroactive links), and `correlationReason` per event.
2. **Causal Timeline:** Opening an incident displays events sorted chronologically with clear visual distinction between `trigger_candidate`, `dependency_failure`, `symptom`, and `recovery_signal`, plus expandable payload inspection.
3. **Deterministic Root Cause with Evidence & Independence Guardrails:** At least 4 distinct failure scenarios produce accurate `probable` root cause hypotheses citing exact `supportingEventIds` and arithmetic scores, while ambiguous or repeated-single-fingerprint scenarios remain capped at `insufficient_evidence` (`<= 39`) and block confirmation (`422`).
4. **Confirmed Assessment Protection & Post-Resolution Integrity:** Confirmed root causes remain locked across subsequent ingestion/reanalysis, and resolved incidents are never auto-reopened by new events.
5. **No Generic CRUD / No Fake Integrations:** UI operates strictly as an investigation workbench + scenario simulator, with zero mock OAuth/cloud connector forms.
6. **Input Validation, Bounds & Error Handling:** Invalid payloads, oversized bodies/batches, out-of-range pagination, invalid state transitions, and unsubstantiated confirmations return clean, structured error responses (`400`/`409`/`413`/`422`) and render clearly in the UI.
7. **Passing Automated Test Suite:** `npm test` executes unit + Supertest integration tests cleanly with zero skipped assertions and all critical paths passing.

---

## 16. 72-Hour Implementation Priorities

### Phase 1 (Hours 0–24): Foundation, Models, Normalization & Correlation Core [P0]
- Initialize modular monorepo (`server/` + `client/`) with ESLint/formatting, MongoDB connection, `1mb` payload limit, and centralized error middleware.
- Implement `Incident` and `Event` (nullable `incidentId`) Mongoose schemas + partial/compound indexes.
- Implement `zod` input validation + event normalization, bounds enforcement, key/trace namespacing, and fingerprinting service.
- Implement service topology map + deterministic correlation engine (atomic deduplication, deterministic multi-incident winner selection, retroactive trigger linking).
- Unit tests for normalizer and correlation engine.

### Phase 2 (Hours 24–48): Root Cause Engine, REST API & Simulator [P0]
- Implement deterministic `rootCauseEngine` (exact 5-rule scoring formulas, Independence Gate, confirmed-lock protection).
- Implement all REST endpoints (`/health`, `/events`, `/events/batch` with `207` partial-failure semantics, `/incidents`, `/timeline`, `/status` with reopen rules, `/notes`, `/root-cause/confirm`, `/reanalyze`).
- Build the 5 realistic simulated production failure scenarios + reset (`GET /simulations/scenarios`, `POST /simulations/run`, `POST /simulations/reset`):
  1. *Bad Checkout Deployment* (`BAD_DEPLOYMENT`)
  2. *Postgres Connection Pool Exhaustion* (`DB_POOL_EXHAUSTION`)
  3. *Payment Gateway Timeout Cascade* (`DOWNSTREAM_DEPENDENCY_OUTAGE`)
  4. *Redis Cache Outage & Latency Spike* (`CACHE_FAILURE_OR_STAMPEDE`)
  5. *Ambiguous Isolated 5xx Errors* (`insufficient_evidence` — proves Independence Gate & `422` guardrail)
  - **Simulator Repeatability, Isolation & Timestamps:** Each run generates a unique `runId`, tags events with `simulationRunId` (`simulationRunId` partitioning keeps Tiers 0–3 and retroactive linking isolated per run and completely separate from real `simulationRunId: null` incidents even when scenarios share `environment` or service topology without intermediate resets), namespaces generated `externalEventId`, `traceId`, and `correlationKey` tokens with `runId`, and anchors scenario offsets relative to `Date.now()` (`T_anchor - offset`, all `<= Date.now()`). `POST /api/simulations/reset` cleanly purges simulator-only records (`runId`-scoped or all simulated runs) without affecting external events.
- Write Jest + Supertest integration test suite covering all API contracts, concurrency/idempotency, and guardrails.

### Phase 3 (Hours 48–72): Investigation Workbench UI, Integration & Hardening [P0 / P1]
- **P0 UI:** React + Vite + Tailwind CSS workbench:
  - Incident Triage Queue (filters, severity/confidence badges, blast radius, pagination).
  - Incident Investigation Workspace (Correlated Causal Timeline, Evidence-linked Root Cause Panel with score breakdown & competing-evidence banner, guarded Confirm/Dismiss/Unconfirm actions, Status workflow & Notes).
  - Scenario Simulator drawer (with environment selector + "Reset Simulator Data" control) + Custom Raw Event JSON tester.
- **P1 Polish (only if P0 is green & tested):**
  - Timeline event search & highlight-jump from evidence chips.
  - Service dependency mini-visualization (static SVG/Tailwind topology strip highlighting affected nodes in the incident).
- **Final Verification:** Full Jest + Supertest run, end-to-end manual UI walkthrough of all 5 scenarios, README setup instructions.

---

## 17. Implementation Acceptance Checklist

Use this checklist as the pre-merge gate before marking the 72-hour build complete:

- [ ] **Schema & Indexes:** Exactly two Mongoose models (`Incident`, `Event`); `Event.incidentId` is nullable (`default: null`); unique partial index on `{ source: 1, externalEventId: 1 }`; compound indexes verified.
- [ ] **Validation & Bounds:** Global `1mb` JSON limit (`413`); batch max `200` (`400`); `attributes <= 16KB`, `rawPayload <= 32KB`, `message <= 1000`; pagination enforces `page >= 1` and `limit <= 100` (`<= 500` on timeline).
- [ ] **Namespaced Correlation:** `traceId` and `correlationKey` stored/matched as `trace:<env>:<id>` and `key:<env>:<key>`; environment isolation verified.
- [ ] **Winner Selection & Non-Merging:** Competing active incidents never auto-merge; deterministic comparator selects single winner across Tiers 1–3.
- [ ] **Retroactive Linking:** Unattached `trigger_candidate` events (`incidentId: null`) within 15m are claimed atomically via conditional `updateMany`; `startedAt`, `affectedServices`, `uniqueEventCount`, `eventCount`, and `rootCauseAssessment` reflect them immediately.
- [ ] **Concurrency-Safe Deduplication:** Duplicate `(source, externalEventId)` returns `200` idempotently; repeat `error`/`metric_anomaly` within 2m increments `occurrenceCount` atomically via `findOneAndUpdate`.
- [ ] **Exact Scoring & Independence Gate:** All 5 root-cause rules implement exact additive/penalty formulas; single-fingerprint repeats (`occurrenceCount > 1` or duplicate-fingerprint docs) are capped at `<= 39` (`insufficient_evidence`); `POST /root-cause/confirm` returns `422` when Independence Gate or score `< 65` fails.
- [ ] **Confirmed Assessment Lock:** `reanalyze` and new event ingestion preserve `confirmed` status, `primaryHypothesisId`, `confirmedBy`, `confirmedAt`, and surface `hasNewCompetingEvidence` non-destructively; second confirm returns `409`.
- [ ] **Lifecycle & Post-Resolution:** `resolved` incidents never auto-correlate new events; explicit reopen (`resolved` → `open`) clears `resolvedAt`; `resolved` → `investigating` returns `409`.
- [ ] **Batch Consistency:** `POST /api/events/batch` pre-validates, sorts chronologically, runs atomic per-item writes without requiring replica-set transactions, reanalyzes once per touched incident, and returns `201` / `207` / `422`.
- [ ] **Simulator Repeatability, Isolation & Reset:** Each run uses a fresh `runId` and relative `<= now` timestamps; correlation Tiers 0–3 and retroactive linking isolate events by `simulationRunId` (never merging across scenario runs or into non-simulator incidents); `POST /api/simulations/reset` cleanly clears simulator records.
- [ ] **Tests & UI:** All Jest unit + Supertest integration tests pass with zero skipped assertions; React workbench has zero fake cloud integrations or generic CRUD forms.

---

## Key Architectural Decisions Summary (For Review)

1. **Two-Collection Schema (`Incident` + `Event`) + Code-Defined Topology/Rules:** Avoids premature DB rule-builder complexity in 72 hours while keeping inference 100% versioned, deterministic, and unit-testable.
2. **Nullable `Event.incidentId` with Atomic Retroactive Trigger Linking:** Healthy `deploy` / `config_change` events remain unattached (`incidentId: null`) until an incident opens within 15 minutes on that service path, at which point they are claimed atomically without race conditions.
3. **Independence Gate & Confirmed Lock:** Automated rules cap at `probable` (`<= 95`). Repeated occurrences of one fingerprint never count as multiple independent signals. Confirmed assessments remain locked across reanalysis, flagging competing evidence non-destructively.
4. **Simulator Uses the Real Pipeline + Clean Reset:** `POST /api/simulations/run` invokes the exact same validation, normalization, correlation, and inference pipeline as external event ingestion, paired with `runId` namespacing and `POST /api/simulations/reset` for repeatable demos.
