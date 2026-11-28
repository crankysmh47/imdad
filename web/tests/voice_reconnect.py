"""Exercise a dropped browser voice connection while the microphone is held."""
import argparse
from playwright.sync_api import sync_playwright, expect

parser = argparse.ArgumentParser()
parser.add_argument("--base", required=True)
base = parser.parse_args().base.rstrip("/")

with sync_playwright() as playwright:
    browser = playwright.chromium.launch(channel="chrome", args=["--use-fake-device-for-media-stream"])
    context = browser.new_context(permissions=["microphone"])
    caller = context.new_page()
    caller.goto(base + "/#report")
    opened = []
    closed = []

    def connect(client):
        server = client.connect_to_server()
        opened.append(len(opened))
        def forward(message):
            if isinstance(message, bytes) and not closed:
                closed.append(True)
                client.close(code=1011, reason="Training disconnect")
                server.close()
            elif not closed or len(opened) > 1:
                server.send(message)
        client.on_message(forward)
        server.on_message(client.send)

    caller.route_web_socket("**/api/v1/voice", connect)
    caller.get_by_text("Talk to rescue", exact=True).click()
    caller.get_by_role("button", name="Open in-app call").click()
    caller.get_by_role("button", name="Join voice call").click()
    talk = caller.locator("[data-talk]")
    expect(talk).to_be_enabled()
    talk.focus()
    caller.keyboard.down("Space")
    expect(caller.locator(".voice-state")).to_contain_text("Reconnecting")
    caller.keyboard.up("Space")
    expect(talk).to_be_enabled()
    expect(talk).to_have_attribute("aria-pressed", "false")
    assert len(opened) >= 2 and closed
    print("Voice transport rejoined following a mid-speech disconnect.")
