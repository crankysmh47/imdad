# Pull request · Nida-Grid frontend

Base `main` · Compare `track/frontend`

## Milestones

1. **Civilian intake and design system.** Role entry, light and dark themes, English and Urdu controls with local Nastaliq, incident pictograms, scene and witness pins, approximate desk suggestion with manual override, training ticket, and an offline text outbox.
2. **Dispatcher and voice.** Three-pane queue, map and incident brief. Resizable panes, case age and priority, exact Urdu evidence, keyboard shortcuts and command palette. AudioWorklet capture with ScriptProcessor fallback and 16 kHz PCM over the existing WebSocket.
3. **Crew and tracking.** Crew sign-in and server-authorized transitions, scoped tracking, share and simulated WhatsApp preview. Pending close/referral can be canceled before the write.
4. **Demo and delivery.** Repeatable Faizabad walkthrough, two-minute pitch script, same-origin map assets, tests, audits, privacy/terms and credits.

## Run

From the repository root, install `requirements.txt` into the Python 3.11+ environment and run `python run.py` for the mock. Open the URL printed by the server and select **Run the 60-second demo**. Use the fixture passcode displayed on the demo form. Run `python run.py --live` for the SQLite backend with the team's configured passcode and providers. No separate frontend build is needed. [Walkthrough and checks](DEMO.md)

## Screenshots

- [Civilian intake, light, mobile](screenshots/caller-light-en-390.png)
- [Tracking, light, mobile Urdu RTL](screenshots/ticket-light-ur-390.png)
- [Dispatcher queue, dark, desktop](screenshots/queue-dark-en-1440.png)
- [Incident workstation, dark, desktop](screenshots/desk-dark-en-1440.png)
- [Crew, dark, mobile](screenshots/crew-dark-en-390.png)

## Verification

- Shared smoke passed before and after editing. SQLite verification passed all eight groups.
- Chrome completed the caller, dispatcher and crew flows in fixture mode and on the live backend with stub providers. Verified recorded messages, two-way voice, fire escalation, scoped tracking, a mid-speech disconnect and reconnect, denied microphone and geolocation, offline text recovery, expired sessions, and invalid links.
- Keyboard-only three-role path passed. The responsive matrix covered 11 routes, six widths and both themes and languages. It reported zero horizontal overflows, browser errors, cross-origin requests or violations in the measured axe runs.
- Lighthouse mobile performance/accessibility scores were **95/100** civilian, **96/100** tracker, **99/100** dispatcher and **98/100** crew.

## Contract gaps and assumptions

Live vehicle movement, traffic-aware routing, authoritative desk jurisdiction, general translation, word-level audio timing, confidence, dispatcher presence, guaranteed case-creation retry and recording retention require backend support. The frontend displays contract data and clearly labels training or estimated behavior. [Contract notes](CONTRACT_NOTES.md)

## Hosted re-test

1. Serve the same branch over HTTPS with the team's configured inference credentials and persistent storage.
2. From separate devices, check real microphone permission, speech intelligibility and playback. Use a spoken Urdu crash and a later fire.
3. Verify both desk rosters, actual road geometry, a declined assignment, a competing assignment, and the caller update after crew departure.
4. Open an independently scoped tracking link on a phone, then test a wrong case and expiry.
5. Record the final walkthrough with configured providers and fictional incident data.
