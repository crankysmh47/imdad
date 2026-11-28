import argparse,json
from playwright.sync_api import sync_playwright,expect
from pathlib import Path
parser=argparse.ArgumentParser();parser.add_argument("--base",required=True);args=parser.parse_args()
with sync_playwright() as p:
 b=p.chromium.launch(channel="chrome",args=["--enable-unsafe-swiftshader"])
 page=b.new_page(viewport={"width":1440,"height":960})
 page.goto(args.base+"/#staff")
 page.locator("[name=id]").fill("rawalpindi");page.locator("[name=passcode]").fill("fixture")
 page.get_by_role("button",name="Sign in",exact=True).click()
 expect(page.locator("#map")).to_be_visible()
 page.locator("[data-case]").first.click()
 page.wait_for_timeout(25000)
 page.add_script_tag(path="C:/Users/SS Traders/AppData/Local/Temp/nida-review-b607ad04a10745ea9f09466296a2b089/nida-qa/node_modules/axe-core/axe.min.js")
 result=page.evaluate("async()=>{const a=await axe.run({runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa']}});return a.violations.map(x=>({id:x.id,nodes:x.nodes.map(n=>n.target)}))}")
 print(json.dumps({"violations":result,"renderer":page.locator("#map").get_attribute("data-renderer")}))
 page.screenshot(path="D:/Projects/Hackathon/nida-grid/web/screenshots/dispatcher3d-case.png")
 b.close()
