# Faizabad walkthrough

Use fictional reports and separate browser tabs for the caller, dispatcher and crew.

## Scripted fixture

Run `python run.py` and open the printed URL. Choose **Run the 60-second demo**. The walkthrough creates a Rawalpindi case, streams a scripted Urdu report and confirms the scene. In the dispatcher view, approve the recommended ambulance. **Demo caller phrase** adds the scripted fire report for reassessment. Staff sign-ins use passcode `imdad`.

## Live backend

For a direct in-app conversation, choose a scene pin or use **My location**, optionally attach a photo, and select **Call a dispatcher**. At the desk, open the **Call waiting** ticket and select **Answer call**. Use the ticket’s map, scene photos, and **Fill in case details** while talking. The separate **Call 1122** link opens the official phone dialer.

The map’s **Return to Islamabad and Rawalpindi** control restores the area view. It preserves the selected ticket and any scene or witness pin. A voice note made before placing a call is available on the same ticket through **Play caller recording**.

1. Open **Civilian** and tap **Record voice report**. Say “فیض آباد پل کے قریب گاڑی اور موٹر سائیکل ٹکرائی ہیں۔ ایک شخص زخمی ہے۔” Tap **Stop and send** to open the ticket. You can also place a pin before recording.
2. Sign in on another tab as dispatcher `rawalpindi` and open the new case. Check the Urdu transcript and evidence, confirm the scene and dispatch an ambulance. To correct the report, select a source turn under **Correct report and read back**, enter the correction and the Urdu wording, and send it to the caller for confirmation.
3. Open **Crew**, sign in with the assigned unit ID and acknowledge and depart. Check that the caller sees **En route** and that the simulated WhatsApp link opens the same status in a fresh tab.
4. At the desk, select **Join caller conversation**. On the caller ticket, join and hold the voice control. Say “اب گاڑی میں آگ لگ گئی ہے۔” Release, select **Review new info** at the desk and approve the fire unit. Confirm the two assignments and then clear both crews.

## Browser checks

Refresh the caller and the tracking link in their own tabs. Verify that their sessions survive refresh and the fresh tracking tab has no staff or caller credentials. Repeat the handoff on a narrow viewport, check Urdu layout, and verify that the fixture shortcuts are hidden against the live backend.

With the fixture running, install Playwright and use an installed Chrome to run the voice regression check.

```powershell
python -m pip install playwright
python web/tests/browser_voice.py --base http://127.0.0.1:8000
python web/tests/browser_intake.py --base http://127.0.0.1:8000
```
