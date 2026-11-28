# Faizabad walkthrough

Nida-Grid is a training prototype. Use fictional descriptions and fixture accounts. The browser calls the same server that serves the app.

## Guided demo

Run `python run.py` from the repository root and open the URL printed by the server. Choose **Run the 60-second demo**, enter the displayed fixture passcode, then select **Run scenario**. The guided flow sends a case with a map pin, streams fixture PCM over the voice socket, receives the scripted Urdu turn, confirms the scene, reserves an ambulance, and advances the authorized crew. Open the resulting tracking link. **Reset training run** clears the unit and closes the completed case. The audit history remains.

## Two-minute pitch with separate roles

| Time | Show |
| --- | --- |
| 0:00–0:25 | Open **Civilian**, load the Faizabad scene or place the pin, select **Talk to rescue**, and open the in-app call. Open the corresponding case as the Rawalpindi dispatcher in another tab. Connect both voice channels. |
| 0:25–0:55 | Speak the report below. Show the signal waveform, exact Urdu evidence, source-labeled ETA and recommended ambulance. Confirm the caller's scene pin and approve the dispatch. |
| 0:55–1:25 | Sign in as the assigned crew, acknowledge the assignment, then select **Depart**. Verify the civilian ticket changes to **En route**. Open the **Simulated** WhatsApp link in a separate browser context. |
| 1:25–1:55 | Send a follow-up voice turn about a vehicle fire. On the desk, **Review new information** and approve the eligible fire unit. Show the independent assignments and the decision history. |

Caller report. **فیض آباد پل کے قریب گاڑی اور موٹر سائیکل ٹکرائی ہیں۔ ایک شخص زخمی ہے۔**

Follow-up. **اب گاڑی میں آگ لگ گئی ہے۔**

The mock emits these scripted phrases, while microphone audio is still relayed between the browser participants. The live backend uses its configured recognition provider.

## Verification commands

Use the Python environment in the root README. The frontend is served as static ES modules by FastAPI.

```powershell
python run.py
python run.py --live
python checks/smoke.py
python backend/verify.py
node web/tests/client.mjs
python -m pip install playwright
python web/tests/browser_smoke.py --base <URL-printed-by-run.py>
python web/tests/browser_edges.py --base <URL-printed-by-run.py>
```

Run the two server commands separately. For the live browser check, pass the configured training passcode with `--passcode`. The browser check expects installed Chrome. `--captures <directory>` saves the role screenshots.
