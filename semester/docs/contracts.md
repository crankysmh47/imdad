# Wire Contracts & Schema Inventory

## 1. Schemas & Examples
- Event envelope schema (Draft 2020-12 `oneOf` by `type`): [contracts/event.schema.json](../contracts/event.schema.json)
- World snapshot schema: [contracts/snapshot.schema.json](../contracts/snapshot.schema.json)
- Checked-in examples under `semester/contracts/examples/`:
  - `event-facts.json`, `event-pin.json`, `event-availability.json`, `event-tick.json`, `event-approve.json`, `event-close.json`, `event-retry.json`
  - `batch.json`, `policy-validate.json`, `policy-activate.json`, `scenario.json`, `reset.json`, `error-409.json`, `state-snapshot.json`

## 2. Strict JSON Rules (`StrictJson.java`)
- Duplicate JSON object keys rejected (`StreamReadFeature.STRICT_DUPLICATE_DETECTION`).
- Unknown fields rejected (`rejectUnknownFields`).
- Zero scalar coercion: booleans (`true`/`false`), strings (`"1"`), and floats (`1.5`) are rejected for integer fields; numbers are rejected for strings/booleans.
- Identifiers match `^[A-Za-z0-9_-]{1,64}$`.
- Enums serialize in lowercase `snake_case` and reject wrong-case wire strings.
- Cross-field consistency enforced in `Facts`: positive/denied hazards require `hazards.<key>` evidence, `affected` requires `affected`, `placeText` requires `place_text`, tags require `tags.<tag>` (except derived `fire` when `hazards.fire == reported` with `hazards.fire` evidence), `fire_tag_suppressed` requires `tags.fire` + `hazards.fire=denied`, and explicit flags require `action` evidence.

## 3. HTTP Endpoints (`/sim/v1/*`)

| Method & Path | Request | Response / Error Mapping |
|---|---|---|
| `GET /sim/v1/health` | — | `status`, `mode=simulation`, `runId`, `now`, `seq`, `policyHash`, `workerCount` |
| `GET /sim/v1/state` | — | `WorldView` (`cases`, `units`, `bindings` sorted by ID, `pendingOrder`, `alerts`, latest 100 `traces`) |
| `GET /sim/v1/policy` | — | `source`, `hash`, ordered `rules` |
| `POST /sim/v1/policy/validate` | `{source}` | `valid`, `diagnostics`, `candidateHash`, `rules` |
| `POST /sim/v1/policy/activate` | `{runId, eventId, source, expectedHash}` | `200` receipt + `newHash`, `409 STALE_POLICY_HASH`, `422 INVALID_POLICY` |
| `POST /sim/v1/events` | `EventEnvelope` | `200` `Receipt`, `400/403/404/409/413/415/422/503` |
| `POST /sim/v1/batch` | `{runId, eventId, events}` (1..200 `facts`/`pin`/`availability`, <= 2 MiB) | `200` atomic `Receipt` |
| `POST /sim/v1/scenario` | `{runId, eventId, name}` (`compound`/`threshold`/`contention`) | `200` `Receipt` (`409` for `contention` if world non-empty) |
| `GET /sim/v1/journal` | — | Downloadable JSONL (`header`, `policy`, `command`, `trace`, `digest`) |
| `POST /sim/v1/reset` | `{currentRunId, newRunId, fixture}` | `200` clean `WorldView` |
