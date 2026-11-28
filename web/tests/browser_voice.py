"""Check that releasing push-to-talk ends a caller turn on the fixture server."""

import argparse
import json
import os
import time

from playwright.sync_api import expect, sync_playwright

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--base", default="http://127.0.0.1:8000")
base = parser.parse_args().base.rstrip("/")

with sync_playwright() as playwright:
    browser = playwright.chromium.launch(
        channel="chrome",
        args=["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
    )
    context = browser.new_context(permissions=["microphone"])
    caller = context.new_page()
    caller.goto(f"{base}/#caller")
    caller.get_by_role("button", name="Record voice report").click()
    stop = caller.get_by_role("button", name="Stop and send")
    expect(stop).to_be_visible()
    caller.wait_for_timeout(400)
    stop.click()
    caller.get_by_role("button", name="View report status").click(timeout=20000)
    caller.wait_for_function("sessionStorage.getItem('ng_session_caller')")
    case_id = caller.evaluate("JSON.parse(sessionStorage.getItem('ng_session_caller')).case_id")
    other_tab = context.new_page()
    other_tab.goto(f"{base}/#caller")
    expect(other_tab.get_by_role("heading", name="Report an incident")).to_be_visible()
    other_tab.close()

    expect(caller.get_by_text("Waiting for a demo dispatcher to join.")).to_be_visible()
    login = context.request.post(
        f"{base}/api/v1/session",
        data={"role": "dispatcher", "id": "rawalpindi", "passcode": os.getenv("NIDA_TEST_PASSCODE", "fixture")},
    )
    staff = login.json()
    token = staff["token"]
    desk = context.new_page()
    desk.add_init_script("sessionStorage.setItem('ng_session_dispatcher', " + json.dumps(json.dumps(staff)) + ")")
    desk.goto(f"{base}/#dispatcher")
    desk.locator("tr[data-case-id=" + json.dumps(case_id) + "]").click()
    join = desk.get_by_role("button", name="Join caller conversation", exact=True)
    join.click()
    expect(join).to_be_hidden()
    caller.bring_to_front()
    caller.get_by_role("button", name="Join voice call").click()
    talk = caller.get_by_role("button", name="Hold to speak Urdu", exact=True)
    expect(talk).to_be_enabled()
    talk.focus()
    caller.keyboard.down("Space")
    pressed = caller.locator(".voice-inline-box button[aria-pressed=true]")
    expect(pressed).to_be_visible()
    caller.wait_for_timeout(650)
    caller.keyboard.up("Space")
    expect(pressed).to_have_count(0)

    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        report = context.request.get(
            f"{base}/api/v1/cases/{case_id}", headers={"Authorization": f"Bearer {token}"}
        ).json()
        turns = [turn for turn in report["turns"] if turn["source"] == "voice"]
        if len(turns) == 2:
            break
        caller.wait_for_timeout(100)
    else:
        raise AssertionError("The server did not receive a completed voice turn")

    print("Caller voice release and tab isolation passed.")
