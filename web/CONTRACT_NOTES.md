# Contract notes for the backend owner

## Voice receipt and live location additions

- Caller voice turns with `receipt: true` on `turn_end` receive `turn_received` when processing starts and `turn_saved` when the final transcript is stored. An identical retry on that ticket returns the saved receipt without appending another turn. Existing live call clients can omit the flag.
- A final caller voice turn with one recognized landmark can set the initial unconfirmed scene pin. The optional `spoken_scene` field gives its label. Provisional matches remain suggestions. The training landmark list covers named places in Rawalpindi and Islamabad. A manually placed pin takes precedence, and the dispatcher confirms or requests a correction before assigning.
- `POST /cases/{case_id}/location` accepts the caller's own browser GPS. `POST /crew/assignments/{assignment_id}/location` accepts GPS from only the assigned crew after acknowledgement. Both accept `{point:[longitude,latitude]}` or `{point:null}` to stop. The latest fix is `{point,at}`. It is held in memory for 30 seconds per app process and requires a single worker or a shared ephemeral store. Caller and dispatcher case views can read authorized updates as `caller_gps` and `assignments[].crew_gps`. Shared tracking links receive status and estimated routes with no live GPS coordinates.

The frontend stays on HTTP and WebSocket v1. These proposals cover remaining gaps.

| Gap in v1 | What the frontend can show today | Proposed backend change |
| --- | --- | --- |
| `GET /cases` returns only ID, desk, status and creation time. | Bounded reads of recent case details supply incident type, place, urgency and duplicate links. | Add role-scoped `updated_at`, `brief`, `urgency`, `place_text` and `linked_to` to the queue summary, with pagination and an ordering rule. |
| The human case number is absent. | A display reference uses the desk and full opaque ID encoded in base 36. API requests use the original ID. | Expose an immutable, server-issued `display_reference`. |
| No dispatch-desk jurisdiction or cross-desk transfer API. | The civilian gets an approximate fixture-area suggestion with a manual override. The confirmed scene pin controls routing. | Publish authoritative boundaries or a role-neutral endpoint that resolves a point to candidate desks. Define the overlap and handoff behavior. |
| Case creation lacks an idempotency key. | The browser queues a text report when clearly offline and submits once after reconnect. A lost POST response requires manual reconciliation. | Accept a client-generated creation key and return the original scoped case on an identical retry. |
| No authenticated presence, fleet availability summary or traffic. | Polling shows server-confirmed status, ranked eligible candidates after confirmation, and device GPS for crews that are sharing it. | Add desk/crew presence, a scoped fleet snapshot and a traffic provider. |
| No recording storage or playback contract. | The caller previews locally, then sends PCM. The desk hears relayed audio if connected and can read the transcript afterward. | Add authenticated recording playback if needed, with a retention policy. |
| No word boundaries, general English translation or assessment confidence. | Provisional and final Urdu stay distinct. Dispatchers see exact evidence and rules. | Add ASR word timings with stable turn IDs, optional reviewed translation and the provenance of any calibrated confidence value. |
| Crew assignment has coordinates, route geometry, ETA and hazards. | The screen shows scene coordinates and distance derived from real route geometry when supplied. | Add verified scene address, access notes, route distance, and a decline reason if desired. |
| Most transitions are one-way. | Undo cancels an unsubmitted close or referral. Reopen is a distinct, logged action. | Define reversible transitions and authorization if true server-side undo is required. |
| Simulated fleet records and fixture cases share one store and there is no deletion/reset endpoint. | The walkthrough resets by advancing, clearing and closing its case. It leaves the audit trail in place. | Provide an isolated per-run fixture namespace or an explicit training reset administrative operation. |

The live backend also currently offers `/handover` and `link_case` beyond the written v1 contract. The UI gates those extensions by response availability and live mode.

## Dispatcher 3D pass · data audit

- Case view supplies scene pin, witness pin, final caller turns, assessment type, affected count, hazards, urgency, exact evidence quotes, and revision.
- Candidates supply unit ID, capability, illustrative start, estimated drive time and source. Assignment supplies road geometry when available. Distance is derived from that geometry only.
- No confidence, broad geocoding, alternate route, traffic feed or word-level time alignment is available.
- Dispatcher desk choice is session-scoped. City buttons preview map coverage. Changing jurisdiction requires signing in to the other desk.
- Dispatcher cannot set the caller scene pin. A manually selected map point can be shown locally, but approval still requires the caller pin and dispatcher confirmation.
- Landmark matching uses a small training gazetteer with approximate public-map coordinates. The API scene pin takes precedence.
- Ordinary unit markers use illustrative starts or reported arrival. Any optional route motion must be explicitly labeled training simulation.
