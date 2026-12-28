"""Local-only harness: serves the app against an in-memory fake Supabase so the signed-in UI can be tested."""
import json, os, shutil
B = os.path.dirname(os.path.abspath(__file__)); SITE = os.path.join(B, "..", "site")
shutil.copyfile(os.path.join(B, "fake_supabase.js"), os.path.join(SITE, "_fake.js"))  # edit the copy in build/, not this one
html = open(os.path.join(SITE, "index.html")).read()
i = html.rindex("<script>")
extra = '<script src="_test_brand.js"></script>\n' if os.path.exists(os.path.join(SITE, "_test_brand.js")) else ""
open(os.path.join(SITE, "_test.html"), "w").write(html[:i] + '<script src="_fake.js"></script>\n' + extra + html[i:])
rows = [{"data": r, "zone": "village"} for r in json.load(open(os.path.join(B, "restaurants_final.json")))]
sp = os.path.join(B, "slopes", "slopes_final.json")
if os.path.exists(sp):
    rows += [{"data": r, "zone": "slope"} for r in json.load(open(sp))]
open(os.path.join(SITE, "_testdata.json"), "w").write(json.dumps(rows, ensure_ascii=False))
