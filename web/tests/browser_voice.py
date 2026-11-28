"""Check that releasing push-to-talk ends a caller turn on the fixture server."""

import argparse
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
    caller.get_by_role("button", name="Call rescue in app").click()
    caller.wait_for_function("sessionStorage.getItem('ng_session_caller')")
    case_id = caller.evaluate("JSON.parse(sessionStorage.getItem('ng_session_caller')).case_id")
    other_tab = context.new_page()
    other_tab.goto(f"{base}/#caller")
    expect(other_tab.get_by_role("heading", name="Report an incident")).to_be_visible()
    other_tab.close()

    talk = caller.get_by_role("button", name="Hold to speak Urdu", exact=True)
    talk.focus()
    caller.keyboard.down("Space")
    pressed = caller.locator(".voice-inline-box button[aria-pressed=true]")
    expect(pressed).to_be_visible()
    caller.wait_for_timeout(650)
    caller.keyboard.up("Space")
    expect(pressed).to_have_count(0)

    login = context.request.post(
        f"{base}/api/v1/session",
        data={"role": "dispatcher", "id": "rawalpindi", "passcode": "fixture"},
    )
    token = login.json()["token"]
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        report = context.request.get(
            f"{base}/api/v1/cases/{case_id}", headers={"Authorization": f"Bearer {token}"}
        ).json()
        turns = [turn for turn in report["turns"] if turn["source"] == "voice"]
        if turns:
            assert len(turns) == 1
            break
        caller.wait_for_timeout(100)
    else:
        raise AssertionError("The server did not receive a completed voice turn")

    print("Caller voice release and tab isolation passed.")
