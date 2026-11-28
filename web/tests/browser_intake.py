"""Check recorded intake, voice location, and opt-in device location."""

import argparse
import json
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--base", required=True)
parser.add_argument("--passcode", default="imdad")
args = parser.parse_args()
base = args.base.rstrip("/")

with sync_playwright() as playwright:
    browser = playwright.chromium.launch(
        channel="chrome",
        args=["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
    )
    context = browser.new_context(
        permissions=["microphone", "geolocation"],
        geolocation={"longitude": 73.08, "latitude": 33.66},
        viewport={"width": 390, "height": 844},
    )
    caller = context.new_page()
    errors = []
    caller.on("pageerror", lambda error: errors.append(str(error)))

    def request(path, token=None, **body):
        url = base + "/api/v1" + path
        headers = {"Authorization": "Bearer " + token} if token else {}
        response = (
            context.request.post(url, headers=headers, data=body) if body
            else context.request.get(url, headers=headers)
        )
        assert response.ok, (response.status, response.text())
        return response.json()

    caller.goto(base + "/#caller")
    expect(caller.get_by_role("link", name="Call 1122")).to_have_attribute("href", "tel:1122")
    expect(caller.get_by_role("button", name="Send report", exact=True)).to_be_hidden()
    caller.get_by_role("button", name="Share live location").click()
    expect(caller.get_by_text("Live location will be shared when you send.")).to_be_visible()
    caller.get_by_role("button", name="Record voice report").click()
    stop = caller.get_by_role("button", name="Stop and send")
    expect(stop).to_be_visible()
    caller.wait_for_timeout(450)
    stop.click()
    confirmation = caller.get_by_role("dialog", name="Report submitted")
    expect(confirmation).to_be_visible(timeout=20000)
    expect(confirmation.get_by_role("button", name="View report status")).to_be_focused()
    confirmation.get_by_role("button", name="View report status").click()
    expect(confirmation).to_be_hidden()
    expect(caller.get_by_text("Voice report received", exact=True)).to_be_visible(timeout=20000)
    expect(caller.locator('[aria-current="step"]')).to_contain_text("Received")
    progress = caller.get_by_role("progressbar", name="Response progress")
    expect(progress).to_be_visible()
    expect(progress).to_have_attribute("value", "1")
    assert progress.bounding_box()["y"] > caller.locator(".map-panel").bounding_box()["y"]
    expect(caller.get_by_text("Sharing live location", exact=True)).to_be_visible(timeout=12000)
    caller.wait_for_function("document.documentElement.scrollWidth <= innerWidth")

    ticket = caller.evaluate("JSON.parse(sessionStorage.getItem('imdad_session_caller'))")
    case_path = "/cases/" + ticket["case_id"]
    staff = request("/session", role="dispatcher", id="rawalpindi", passcode=args.passcode)["token"]
    view = request(case_path, staff)
    assert len(view["turns"]) == 1 and view["turns"][0]["source"] == "voice"
    assert view["spoken_scene"] == "Faizabad Bridge" and not view["pin_confirmed"]
    assert view["caller_gps"]["point"] == [73.08, 33.66]
    view = request(case_path + "/actions", staff, action="confirm_pin", action_id=str(uuid4()))
    unit = next(c for c in view["candidates"] if c["capability"] == "ambulance")
    request(case_path + "/actions", staff, action="approve", action_id=str(uuid4()),
            unit_id=unit["unit_id"], capability="ambulance", revision=view["assessment"]["revision"])

    crew = context.new_page()
    crew.on("pageerror", lambda error: errors.append(str(error)))
    crew_session = request("/session", role="crew", id=unit["unit_id"], passcode=args.passcode)
    crew.add_init_script(f"sessionStorage.setItem('imdad_session_crew', {json.dumps(json.dumps(crew_session))});")
    crew.goto(base + "/#crew")
    crew.get_by_role("button", name="Acknowledge").click()
    crew.get_by_role("button", name="Share live location").click()
    expect(crew.get_by_text("Sharing live location", exact=True)).to_be_visible()
    expect(caller.get_by_text("Live crew location", exact=False)).to_be_visible()
    expect(progress).to_have_attribute("value", "3")
    tracking = context.new_page()
    tracking.goto(caller.get_by_role("link", name="Open scoped tracking link").get_attribute("href"))
    expect(tracking.locator('[aria-current="step"]')).to_contain_text("Assigned")
    expect(tracking.get_by_text("Live crew location", exact=False)).to_have_count(0)
    crew.bring_to_front()
    if crew.get_by_role("button", name="Stop sharing location").count():
        crew.get_by_role("button", name="Stop sharing location").click()
    expect(caller.get_by_text("Live crew location", exact=False)).to_have_count(0)
    assignment = request("/crew/assignments", crew_session["token"])["assignments"][-1]
    for action in ("depart", "arrive", "clear"):
        request("/crew/assignments/" + assignment["assignment_id"] + "/actions",
                crew_session["token"], action=action, action_id=str(uuid4()))
    expect(progress).to_have_attribute("value", "5")
    assert not errors, errors
    print("Recorded report, suggested scene, caller GPS, and private crew GPS passed.")
