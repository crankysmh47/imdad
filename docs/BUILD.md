# Parallel build plan

Both branches start from the same commit and implement the same [contract](../contracts/v1.md). The estimates are planning timeboxes for one person per track. The core totals **eight focused hours each**, including verification. Add duplicate-call linking and shift handover after the core passes.

| Milestone | You on `track/backend` | Partner on `track/frontend` |
| --- | --- | --- |
| **1 · 2 hours each** | Build scoped caller, desk and crew sessions. Add SQLite cases, turns and timeline. Wire case and pin endpoints to persistent storage. Verify desk and token scope with two case IDs. | Design one visual system and a responsive layout for three roles. Build the caller report form, desk selection, witness and scene pins, status screen and loading/error states against the fixture. |
| **2 · 2.5 hours each** | Implement the voice relay, Urdu ASR adapter and assessment. Stream partials, save final caller turns, validate evidence and map facts to example resource rules. Handle negation, unknowns and manual review. | Build the desk workstation and browser audio client. Show provisional/final Urdu, timestamped evidence, ranked units, review and override controls. Handle microphone permission, push-to-talk, playback and reconnection. |
| **3 · 2 hours each** | Implement OSRM ranking and route geometry, atomic reservation, crew events and decline, close/reopen and agency/WhatsApp receipts. Keep demo rosters isolated. Use a provider stub when verifying locally. | Build the mobile crew assignment card and map, caller progress and scoped WhatsApp preview. Show conflict/decline and close/reopen states. Exercise escalation, refresh and tracking-link use with mock data. |
| **4 · 1.5 hours each** | Run shared smoke checks plus SQLite race, role isolation, stale proposals and token expiry checks. Configure HTTPS hosting, persistent storage and inference credentials. Inspect the live routes using the starter console. | Run three roles on phone and desktop in the fixture, verify keyboard and Urdu layout, then repeat against the integrated app. Own the two-minute walkthrough, demo assets and frontend provider attribution. |

## Ownership and independent checkpoints

- **Backend owns** `backend/`, server dependencies and deployment configuration. Export a FastAPI `router` from `backend/api.py` with the `/api/v1` prefix. Start fixtures with `python run.py`. To check your server, start `python run.py --live --port 8001` and run `python checks/smoke.py --base http://127.0.0.1:8001` with matching test credentials. Talk to the API using the starter console or a client while the partner works on the UI.
- **Frontend owns** `web/`, including the map, browser microphone and server-driven status displays. Use `python run.py` and the fixture credentials in the contract. Keep fetch calls and audio on the same origin. Treat the mock as the server from day one so switching modes requires no frontend edit. Keep layout and state handling in the UI and let the server decide eligibility, permissions and transitions.
- **Shared** `contracts/`, `checks/`, `mock/` and `run.py` are based on this starter commit. Discuss contract changes before merging them, including any shape changes needed for the UI. Keep the fixture and smoke check aligned with agreed changes.

## Merge and verify

1. Each person opens a PR from their track once their independent checkpoint passes. Backend can merge first with the starter console. Frontend can merge first with the fixture. Keep logically separate PRs.
2. On merged `main`, start the live backend with `python run.py --live` and open the same UI. The launch script mounts `web/` after the API. Use one URL and server-owned credentials. Set deployment-specific provider keys on the server.
3. Run the shared smoke check and the SRS scenarios from separate caller, dispatcher and crew sessions. Confirm the second city, declined unit, replay-safe approval, spoken Urdu, dropped connection and case-link isolation. During the walkthrough, deliberately report a fire after the first ambulance is assigned and approve the second unit.
4. Record the verified flow and prepare the public submission once the team is ready to change visibility.

The starter smoke check exercises HTTP and the fixture voice protocol. Live Urdu accuracy, route coverage on arbitrary pins and browser audio playback need their own checks during the build. The labelled fixture drives a scripted walkthrough, including a later fire and a booking conflict, without agency or inference credentials.
