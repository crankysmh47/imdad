# Contract notes for the backend owner

The frontend stays on HTTP and WebSocket v1. These additions would unlock the remaining product behavior.

| Gap in v1 | What the frontend can show today | Proposed backend change |
| --- | --- | --- |
| `GET /cases` returns only ID, desk, status and creation time. | Bounded reads of recent case details supply incident type, place, urgency and duplicate links. | Add role-scoped `updated_at`, `brief`, `urgency`, `place_text` and `linked_to` to the queue summary, with pagination and an ordering rule. |
| The human case number is absent. | A display reference uses the desk and full opaque ID encoded in base 36. API requests use the original ID. | Expose an immutable, server-issued `display_reference`. |
| No dispatch-desk jurisdiction or cross-desk transfer API. | The civilian gets an approximate fixture-area suggestion with a manual override. The confirmed scene pin controls routing. | Publish authoritative boundaries or a role-neutral endpoint that resolves a point to candidate desks. Define the overlap and handoff behavior. |
| Case creation lacks an idempotency key. | The browser queues a text report when clearly offline and submits once after reconnect. A lost POST response requires manual reconciliation. | Accept a client-generated creation key and return the original scoped case on an identical retry. |
| No authenticated presence, fleet availability summary, vehicle coordinates or traffic. | Polling shows server-confirmed status, ranked eligible candidates after confirmation, illustrative starts and reported arrival. The shift summary is computed from recent loaded records. | Add desk/crew presence and heartbeat data, a scoped fleet snapshot, traffic provider source and timestamp, and location events with freshness and permission rules. |
| Voice final is only sent to the desk. No recording storage or playback contract. | The caller previews locally, then sends PCM. The desk hears relayed audio if connected and can read the transcript afterward. | Add caller turn acknowledgement and, if needed, authenticated recording playback with a retention policy. |
| No word boundaries, general English translation or assessment confidence. | Provisional and final Urdu stay distinct. Dispatchers see exact evidence and rules. | Add ASR word timings with stable turn IDs, optional reviewed translation and the provenance of any calibrated confidence value. |
| Crew assignment has coordinates, route geometry, ETA and hazards. | The screen shows scene coordinates and distance derived from real route geometry when supplied. | Add verified scene address, access notes, route distance, and a decline reason if desired. |
| Most transitions are one-way. | Undo cancels an unsubmitted close or referral. Reopen is a distinct, logged action. | Define reversible transitions and authorization if true server-side undo is required. |
| Simulated fleet records and fixture cases share one store and there is no deletion/reset endpoint. | The walkthrough resets by advancing, clearing and closing its case. It leaves the audit trail in place. | Provide an isolated per-run fixture namespace or an explicit training reset administrative operation. |

The live backend also currently offers `/handover` and `link_case` beyond the written v1 contract. The UI gates those extensions by response availability and live mode.
