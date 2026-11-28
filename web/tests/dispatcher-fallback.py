"""Dispatcher supports WebGL failure without losing the call workflow."""
import argparse,json
from playwright.sync_api import sync_playwright,expect
parser=argparse.ArgumentParser();parser.add_argument("--base",required=True);a=parser.parse_args()
with sync_playwright() as p:
 b=p.chromium.launch(channel="chrome",args=["--disable-webgl"])
 page=b.new_page(viewport={"width":1440,"height":960})
 page.goto(a.base+"/#staff")
 page.locator("[name=id]").fill("rawalpindi");page.locator("[name=passcode]").fill("fixture")
 page.get_by_role("button",name="Sign in",exact=True).click()
 expect(page.locator("#map")).to_have_attribute("data-renderer","leaflet",timeout=20000)
 expect(page.locator(".leaflet-image-layer")).to_be_visible()
 page.screenshot(path="D:/Projects/Hackathon/nida-grid/web/screenshots/dispatcher-webgl-fallback.png")
 print("WebGL-disabled Leaflet fallback passed.")
 b.close()
