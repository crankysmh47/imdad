"""Caller-first live call, operator intake, and Urdu mobile layout."""

import argparse
import base64
import json
import os

from playwright.sync_api import expect, sync_playwright

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--base", default="http://127.0.0.1:8016")
parser.add_argument("--api", default=None)
parser.add_argument("--while-recording", action="store_true")
args = parser.parse_args()
base = args.base.rstrip("/")
api = (args.api or base).rstrip("/") + "/api/v1"

with sync_playwright() as playwright:
    browser = playwright.chromium.launch(channel="chrome", args=[
        "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream",
    ])
    handset = browser.new_context(
        viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True,
        permissions=["microphone", "geolocation"], geolocation={"latitude": 33.66444, "longitude": 73.08694},
    )
    errors = []
    caller = handset.new_page()
    caller.on("pageerror", lambda error: errors.append(str(error)))
    caller.goto(base + "/#caller")
    return_area = "Return to Islamabad and Rawalpindi"
    expect(caller.get_by_role("button", name=return_area)).to_be_visible()
    caller.get_by_role("button", name="My location", exact=True).click()
    caller.get_by_role("button", name="Use my location as scene").click()
    caller.get_by_role("button", name=return_area).click()
    caller.get_by_label("Add scene photos (optional)").set_input_files({
        "name": "scene.png", "mimeType": "image/png",
        "buffer": base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jUioAAAAASUVORK5CYII="),
    })
    if args.while_recording:
        caller.get_by_role("button", name="Record voice report", exact=True).click()
        expect(caller.get_by_role("button", name="Stop and send", exact=True)).to_be_visible()
        caller.wait_for_timeout(650)
    caller.get_by_role("button", name="Call a dispatcher", exact=True).click()
    expect(caller.get_by_text("Waiting for the desk to answer.", exact=False)).to_be_visible(timeout=20000)
    session = caller.evaluate("JSON.parse(sessionStorage.getItem('imdad_session_caller'))")
    case_path = api + "/cases/" + session["case_id"]

    staff_context = browser.new_context(permissions=["microphone"])
    login = staff_context.request.post(api + "/session", data={
        "role": "dispatcher", "id": "rawalpindi",
        "passcode": os.environ.get("IMDAD_TEST_PASSCODE", "imdad"),
    })
    assert login.ok, login.status
    staff = login.json()
    staff_headers = {"Authorization": "Bearer " + staff["token"]}
    desk = staff_context.new_page()
    desk.on("pageerror", lambda error: errors.append(str(error)))
    desk.add_init_script("sessionStorage.setItem('imdad_session_dispatcher', " + json.dumps(json.dumps(staff)) + ")")
    desk.goto(base + "/#dispatcher")
    row = desk.locator("tr[data-case-id=" + json.dumps(session["case_id"]) + "]")
    expect(row).to_contain_text("Call waiting", timeout=20000)
    row.click()
    desk.get_by_role("button", name="Answer call", exact=True).click()
    expect(caller.get_by_role("button", name="Hold to speak Urdu")).to_be_enabled(timeout=20000)
    desk.get_by_role("button", name=return_area).click()
    expect(caller.get_by_role("button", name="Hold to speak Urdu")).to_be_enabled()
    if args.while_recording:
        desk.get_by_role("button", name="Play caller recording", exact=True).click(timeout=20000)
        desk.wait_for_function("""() => {
            const player = document.querySelector(".voice-controls audio");
            return player?.duration > 0 && player.currentTime > 0 && !player.error;
        }""")
    desk.get_by_label("Incident type", exact=True).select_option("medical")
    desk.get_by_label("Address or landmark").fill("Faizabad underpass")
    desk.get_by_label("Best entrance or approach").fill("East service road")
    desk.get_by_label("Notes from the call").fill("Caller reports one injured person.")
    desk.get_by_role("button", name="Save case details").click()
    expect(desk.locator('details[data-panel="intake"] summary')).to_contain_text("Saved", timeout=15000)
    desk.locator('details[data-panel="media"] summary').click()
    desk.get_by_role("button", name="View scene photo 1").click()
    expect(desk.get_by_role("img", name="View scene photo 1")).to_be_visible(timeout=15000)
    stored = staff_context.request.get(case_path, headers=staff_headers).json()
    assert stored["operator_details"]["access"] == "East service road"
    assert stored["pin"] == [73.08694, 33.66444]
    assert not stored["call_waiting"]
    public = handset.request.get(case_path, headers={"Authorization": "Bearer " + session["token"]}).json()
    assert "operator_details" not in public
    assert not errors, errors

    urdu = handset.new_page()
    urdu.add_init_script("localStorage.setItem('imdad_lang', 'ur')")
    urdu.goto(base + "/#caller")
    expect(urdu.locator("html")).to_have_attribute("lang", "ur")
    expect(urdu.locator(".urdu-intake-layout")).to_be_visible()
    expect(urdu.get_by_role("heading", name="واقعہ کہاں ہوا؟")).to_be_visible()
    urdu.wait_for_function("document.documentElement.scrollWidth <= innerWidth")
    assert urdu.get_by_role("button", name="امدادی ڈیسک سے بات کریں").bounding_box()["height"] >= 48
    print("Direct caller ticket, map pin, photo, answer, manual intake, and mobile Urdu layout passed.")
