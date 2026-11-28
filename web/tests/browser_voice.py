"""Check that releasing push-to-talk ends a caller turn on the fixture server."""

import argparse
import base64
import json
import os
import re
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
    context.add_init_script("""
        window.audioSourcesPlayed = 0;
        const start = AudioBufferSourceNode.prototype.start;
        AudioBufferSourceNode.prototype.start = function(...args) {
          window.audioSourcesPlayed += 1;
          return start.apply(this, args);
        };
    """)
    caller = context.new_page()
    caller.goto(f"{base}/#caller")
    caller.get_by_label("Add scene photos (optional)").set_input_files({
        "name": "scene.png", "mimeType": "image/png",
        "buffer": base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jUioAAAAASUVORK5CYII="),
    })
    caller.get_by_role("button", name="Record voice report").click()
    stop = caller.get_by_role("button", name="Stop and send")
    expect(stop).to_be_visible()
    caller.wait_for_timeout(400)
    stop.click()
    caller.get_by_role("button", name="View report status").click(timeout=20000)
    caller.wait_for_function("sessionStorage.getItem('imdad_session_caller')")
    case_id = caller.evaluate("JSON.parse(sessionStorage.getItem('imdad_session_caller')).case_id")
    other_tab = context.new_page()
    other_tab.goto(f"{base}/#caller")
    expect(other_tab.get_by_role("heading", name="Report an incident")).to_be_visible()
    other_tab.close()

    expect(caller.get_by_text("Waiting for a demo dispatcher to join.")).to_be_visible()
    login = context.request.post(
        f"{base}/api/v1/session",
        data={"role": "dispatcher", "id": "rawalpindi", "passcode": os.getenv("IMDAD_TEST_PASSCODE", "imdad")},
    )
    staff = login.json()
    token = staff["token"]
    desk = context.new_page()
    desk.add_init_script("""
        const getMic = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
        navigator.mediaDevices.getUserMedia = async (...args) => {
          await new Promise((resolve) => setTimeout(resolve, 350));
          return getMic(...args);
        };
        const worklet = AudioWorklet.prototype.addModule;
        AudioWorklet.prototype.addModule = async function(...args) {
          window.workletLoading = true;
          await new Promise((resolve) => setTimeout(resolve, 450));
          return worklet.apply(this, args);
        };
    """)
    desk.add_init_script("sessionStorage.setItem('imdad_session_dispatcher', " + json.dumps(json.dumps(staff)) + ")")
    desk.goto(f"{base}/#dispatcher")
    desk.locator("tr[data-case-id=" + json.dumps(case_id) + "]").click()
    desk.get_by_role("button", name="Play caller recording", exact=True).click()
    desk.wait_for_function("""() => {
        const player = document.querySelector(".voice-controls audio");
        return player?.duration > 0 && player.currentTime > 0 && !player.error;
    }""")
    desk.locator('details[data-panel="media"] summary').click()
    photo = desk.get_by_role("button", name=re.compile(r"^View scene photo"))
    photo.click()
    expect(desk.get_by_role("img", name=re.compile(r"^View scene photo"))).to_be_visible()
    join = desk.get_by_role("button", name="Join caller conversation", exact=True)
    join.click()
    expect(join).to_be_hidden()
    caller.bring_to_front()
    caller.get_by_role("button", name="Join voice call").click()
    talk = caller.get_by_role("button", name="Hold to speak Urdu", exact=True)
    expect(talk).to_be_enabled()
    before = caller.evaluate("window.audioSourcesPlayed")
    desk.bring_to_front()
    reply = desk.get_by_role("button", name="Hold to speak Urdu", exact=True)
    reply.focus()
    desk.keyboard.down("Space")
    desk.wait_for_function("window.workletLoading === true")
    desk.keyboard.up("Space")
    desk.wait_for_timeout(450)
    expect(desk.get_by_text("Cannot read properties", exact=False)).to_have_count(0)
    desk.keyboard.down("Space")
    desk.wait_for_timeout(1450)
    desk.keyboard.up("Space")
    caller.wait_for_function("(before) => window.audioSourcesPlayed > before", arg=before)
    caller.bring_to_front()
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

    caller.get_by_label("Add missing or corrected information").fill("The entrance is on the service road.")
    caller.get_by_role("button", name="Send update", exact=True).click()
    expect(desk.get_by_role("region", name="Written caller updates").get_by_text("The entrance is on the service road.", exact=True)).to_be_visible()
    with desk.expect_response(lambda response: response.url.endswith(f"/cases/{case_id}/actions")
                              and response.request.method == "POST") as review:
        desk.get_by_role("button", name="Review new info", exact=True).click()
    assert review.value.ok
    updated = context.request.get(f"{base}/api/v1/cases/{case_id}", headers={"Authorization": f"Bearer {token}"}).json()
    assert updated["assessment"]["through_seq"] == updated["turns"][-1]["seq"]
    print("Caller recording replay, photo access, quick-release recovery, both conversation directions and typed follow-up passed.")
