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

On macOS or Linux use `.venv/bin/python` in place of the Windows executable. Open http://127.0.0.1:8000. The starter serves a contract console and an in-memory mock API. The worked example creates a typed report, confirms it, assigns a unit and advances the crew. Use separate caller, desk and crew clients for frontend development. The console includes the fixture credentials.

The frontend runs entirely against the mock with **zero provider keys**. The backend can be built using HTTP clients, the contract console and the checked-in smoke check, independently of the frontend branch.

```powershell
.\.venv\Scripts\python checks/smoke.py
```

The final backend will start with `python run.py --live`, serving the same `web/` and `/api/v1` from one origin. The fallback command above is for loopback fixture development. Agency integrations and WhatsApp are simulations in both modes. Provider keys for speech and the LLM belong on the backend.

The repository is private for team development. The CYE submission plan requires a public source link and a working deployment at submission. Review the repo contents and switch visibility when the team is ready to submit. [CYE rulebook](https://www.capitalyouthexpo.com/rulebooks/04-hackathon.pdf)
