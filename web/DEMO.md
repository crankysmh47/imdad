# Faizabad walkthrough

Use fictional reports and separate browser tabs for the caller, dispatcher and crew.

## Scripted fixture

Run `python run.py` and open the printed URL. Choose **Run the 60-second demo**. The walkthrough creates a Rawalpindi case, streams a scripted Urdu report and confirms the scene. In the dispatcher view, approve the recommended ambulance. **Demo caller phrase** adds the scripted fire report for reassessment. Staff sign-ins use passcode `fixture`.

## Live backend

1. Open **Civilian**, expand **Try the Faizabad training scenario** and choose **Fill Faizabad scenario** to place the training pin. Switch to **Talk to rescue**. Sign in as dispatcher `rawalpindi` and open the ticket in a separate tab.
2. Hold **Hold to speak Urdu**, say “فیض آباد پل کے قریب گاڑی اور موٹر سائیکل ٹکرائی ہیں۔ ایک شخص زخمی ہے۔” and release. On the desk, check the Urdu transcript and evidence, confirm the scene and dispatch the ambulance. Open the live ticket in the caller tab.
3. Open **Crew**, sign in with the assigned unit ID and acknowledge and depart. Check that the caller sees **En route** and that the simulated WhatsApp link opens the same status in a fresh tab.
4. On the caller ticket, hold the voice control and say “اب گاڑی میں آگ لگ گئی ہے۔” Release, select **Review new info** at the desk and approve the fire unit. Confirm the two assignments and then clear both crews.

## Browser checks

Refresh the caller and the tracking link in their own tabs. Verify that their sessions survive refresh and the fresh tracking tab has no staff or caller credentials. Repeat the handoff on a narrow viewport, check Urdu layout, and verify that the fixture shortcuts are hidden against the live backend.

With the fixture running, install Playwright and use an installed Chrome to run the voice regression check.

```powershell
python -m pip install playwright
python web/tests/browser_voice.py --base http://127.0.0.1:8000
```
