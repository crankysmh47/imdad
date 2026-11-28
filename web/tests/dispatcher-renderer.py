import argparse,json
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
parser=argparse.ArgumentParser()
parser.add_argument("--base",required=True)
a=parser.parse_args()
with sync_playwright() as p:
 b=p.chromium.launch(channel="chrome",args=["--enable-unsafe-swiftshader"])
 page=b.new_page(viewport={"width":1440,"height":960})
 logs=[]
 page.on("console",lambda m:logs.append({"level":m.type,"text":m.text}) if m.type in ["warning","error"] else None)
 page.goto(a.base)
 page.evaluate("""async()=>{
 const r=await fetch('/api/v1/session',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({role:'dispatcher',id:'rawalpindi',passcode:'fixture'})});
 sessionStorage.setItem('ng.staff',JSON.stringify(await r.json()));
 }""")
 page.goto(a.base+"/#dispatcher")
 page.reload()
 page.wait_for_timeout(18000)
 print(json.dumps({"renderer":page.locator("#map").get_attribute("data-renderer"),"logs":logs,"text":page.locator("#map").inner_text()[:500]}))
 b.close()
