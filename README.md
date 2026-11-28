# Nida-Grid

Nida-Grid is a training prototype for dispatch desks in Rawalpindi and Islamabad. A caller describes a fictional incident in Urdu and places a scene pin. The dispatcher reviews the report and approves a proposed response. The caller follows the test crew's status on a map and can open a simulated WhatsApp update.

## Start here

- [Software requirements](docs/Nida-Grid%20SRS.docx) covers the scope and acceptance scenarios.
- [Project guide](docs/Nida-Grid%20Project%20Guide.docx) covers data sources, decisions and the pitch.
- [Parallel build plan](docs/BUILD.md) sets the current owners and milestones. It supersedes the ownership and integration seam on pages 6–7 of the Word project guide.
- [Integration contract](contracts/v1.md) defines the shared HTTP and audio interface.

## Run the starter

Use Python 3.11 or newer. From the repo root on Windows:

```powershell
python -m venv .venv
.\.venv\Scripts\python -m pip install -r requirements.txt
.\.venv\Scripts\python run.py
```

On macOS or Linux use `.venv/bin/python` in place of the Windows executable. Open http://127.0.0.1:8000 and choose **Civilian** or **Rescue Team**. Use separate browser tabs for Caller, Dispatcher and Crew. In fixture mode, use the passcode `fixture` for staff sign-in.

The frontend runs against the mock with **zero provider keys**. In **Civilian**, open **Try the Faizabad training scenario**, load the sample report and send it. Sign in as `rawalpindi` from **Rescue Team**, open the case, confirm the scene and approve an ambulance. Sign in as the assigned unit in the third tab, acknowledge the assignment and select **Depart**. The caller tracker updates to **En route**.

**Voice message** records up to 40 seconds with local playback and sends the recording through the existing voice channel for transcription. The desk sees the saved transcript, and can hear the audio during transfer if connected. **Talk to rescue** opens a two-way in-app voice session. The mock relays browser audio and uses scripted Urdu transcription. The workstation can suggest a small set of Twin Cities landmarks from partial or final text. The scene pin confirmed by the dispatcher is the routing destination.

```powershell
.\.venv\Scripts\python checks/smoke.py
```

Use `python run.py --live` to serve the same frontend with the SQLite backend. Live voice providers and staff credentials are configured on the backend. Agency integrations and WhatsApp are simulations in both modes.

## Frontend credits

- Leaflet 1.9.4 (BSD-2-Clause), OpenStreetMap contributors and OpenFreeMap. [Map sources and licenses](web/maps/CREDITS.md)
- Barlow and Barlow Condensed. [SIL Open Font License](web/brand/OFL.txt)

The repository is private for team development. The CYE submission plan requires a public source link and a working deployment at submission. Review the repo contents and switch visibility when the team is ready to submit. [CYE rulebook](https://www.capitalyouthexpo.com/rulebooks/04-hackathon.pdf)
