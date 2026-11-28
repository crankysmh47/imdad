"""Check that motion follows real queue, route and GPS changes."""

import argparse
import json
import os
import re
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--base", default="http://127.0.0.1:8017")
parser.add_argument("--api", default=None)
args = parser.parse_args()
base = args.base.rstrip("/")
api = (args.api or base).rstrip("/") + "/api/v1"

with sync_playwright() as playwright:
    browser = playwright.chromium.launch(channel="chrome")
    desktop = browser.new_context(viewport={"width": 1440, "height": 900})
    passcode = os.environ.get("IMDAD_TEST_PASSCODE", "imdad")

    def req(path, token=None, **data):
        headers = {"Authorization": "Bearer " + token} if token else {}
        response = (desktop.request.post(api + path, headers=headers, data=data) if data
                    else desktop.request.get(api + path, headers=headers))
        assert response.ok, (response.status, response.text()[:250])
        return response.json()

    def open_desk(context, staff):
        page = context.new_page()
        page.add_init_script("sessionStorage.setItem('imdad_session_dispatcher', " + json.dumps(json.dumps(staff)) + ")")
        page.add_init_script("""
          window.routeDraws = 0;
          document.addEventListener("animationstart", (event) => {
            if (event.animationName === "route-draw") window.routeDraws++;
          });
        """)
        page.goto(base + "/#dispatcher")
        return page

    def case_row(page, ticket):
        return page.locator("tr[data-case-id=" + json.dumps(ticket["case_id"]) + "]")

    staff = req("/session", role="dispatcher", id="rawalpindi", passcode=passcode)
    dispatcher = staff["token"]
    ticket = req("/cases", desk="rawalpindi", pin=[73.08694, 33.66444], text="Road crash. One injured person.")
    path = "/cases/" + ticket["case_id"]

    def action(name, **data):
        return req(path + "/actions", dispatcher, action=name, action_id=str(uuid4()), **data)

    desk = open_desk(desktop, staff)
    case_row(desk, ticket).click()
    incoming = req("/cases", desk="rawalpindi", request_call=True)
    incoming_row = case_row(desk, incoming)
    expect(incoming_row).to_contain_text("Call waiting", timeout=20000)
    expect(incoming_row).to_have_class(re.compile(r"\bmotion-incoming-call\b"))
    incoming_row.evaluate("(row) => row.motionProbe = true")

    def crew_action(verb):
        return req(assignment_path + "/actions", crew_token, action=verb, action_id=str(uuid4()))

    view = action("confirm_pin")
    unit = next(candidate for candidate in view["candidates"] if candidate["capability"] == "ambulance")
    view = action("approve", unit_id=unit["unit_id"], capability="ambulance", revision=None, reason="Motion verification")
    assignment = view["assignments"][0]
    assignment_path = "/crew/assignments/" + assignment["assignment_id"]
    crew_token = req("/session", role="crew", id=unit["unit_id"], passcode=passcode)["token"]
    crew_action("acknowledge")
    desk.wait_for_function("window.routeDraws > 0", timeout=15000)
    expect(desk.locator(".route-trace")).to_have_count(0, timeout=5000)

    caller = desktop.new_page()
    caller.add_init_script("sessionStorage.setItem('imdad_session_caller', " +
                           json.dumps(json.dumps({"case_id": ticket["case_id"], "token": ticket["caller_token"]})) + ")")
    caller.goto(base + "/#caller")
    progress = caller.get_by_role("progressbar", name="Response progress")
    expect(progress).to_have_attribute("value", "3", timeout=20000)
    expect(caller.locator(".route-ink")).to_be_visible(timeout=15000)
    caller.locator(".route-ink").evaluate("(path) => path.motionProbe = true")
    progress.evaluate("(bar) => bar.motionProbe = true")
    req(assignment_path + "/location", crew_token, point=[73.075, 33.648], accuracy=10)
    live = caller.locator("path.map-unit-live")
    expect(live).to_be_visible(timeout=15000)
    live.evaluate("""path => {
      window.gpsFrames = 0;
      path.motionProbe = true;
      new MutationObserver(() => window.gpsFrames++)
        .observe(path, {attributes: true, attributeFilter: ["d"]});
    }""")
    req(assignment_path + "/location", crew_token, point=[73.077, 33.653], accuracy=10)
    caller.wait_for_function("window.gpsFrames >= 3", timeout=15000)
    crew_action("depart")
    expect(progress).to_have_attribute("value", "4", timeout=15000)
    assert progress.evaluate("(bar) => bar.motionProbe")
    assert live.evaluate("(path) => path.motionProbe")
    assert caller.locator(".route-ink").evaluate("(path) => path.motionProbe")
    assert incoming_row.evaluate("(row) => row.motionProbe")

    reduced = browser.new_context(viewport={"width": 1440, "height": 900}, reduced_motion="reduce")
    reduced.add_init_script("""
      const getContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function(type, ...args) {
        return type === "webgl" || type === "webgl2" || type === "experimental-webgl"
          ? null : getContext.call(this, type, ...args);
      };
    """)
    reduced_desk = open_desk(reduced, staff)
    case_row(reduced_desk, ticket).click()
    expect(reduced_desk.locator(".route-ink")).to_be_visible(timeout=15000)
    expect(reduced_desk.locator(".disp-map-canvas .leaflet-image-layer")).to_be_visible(timeout=15000)
    expect(reduced_desk.locator(".route-trace")).to_have_count(0)
    assert reduced_desk.evaluate("window.routeDraws") == 0

    caller.bring_to_front()
    req(assignment_path + "/location", crew_token, point=None)
    expect(live).to_have_count(0, timeout=15000)
    crew_action("arrive")
    expect(progress).to_have_attribute("value", "5", timeout=15000)
    crew_action("clear")
    action("close", reason="Motion verification finished")
    req("/cases/" + incoming["case_id"] + "/actions", dispatcher,
        action="close", action_id=str(uuid4()), reason="Motion verification finished")
    print("Waiting call, stable route, actual GPS tween, caller progress and reduced motion passed.")
