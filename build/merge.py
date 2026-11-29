import json, re, os, sys
D = os.path.dirname(os.path.abspath(__file__))
p = f"{D}/index.html"
s = open(p).read()
m = re.search(r'(<script type="application/json" id="restaurant-data">)(.*?)(</script>)', s, re.S)
data = json.loads(m.group(2))
cats = json.load(open(f"{D}/cats.json"))
ratings = {}
for f in ("ratings_lelac.json", "ratings_valclaret.json"):
    fp = f"{D}/{f}"
    if os.path.exists(fp):
        for r in json.load(open(fp)):
            ratings[r["id"]] = r
found = 0
for r in data:
    r["categories"] = cats[r["id"]]
    x = ratings.get(r["id"])
    if x and isinstance(x.get("rating"), (int, float)) and 0 < x["rating"] <= 5:
        url = x.get("url") if str(x.get("url") or "").startswith("https://") else None
        r["rating"] = {"value": round(float(x["rating"]), 1), "count": x.get("reviews"), "source": x.get("source"), "url": url, "rank": x.get("rank_note")}
        found += 1
    else:
        r.pop("rating", None)
FLAG={"la-queue-de-cochon":"Listed as permanently closed on Wanderlog; call before going.","la-pignatta":"Listed as permanently closed on Wanderlog; call before going.","karl-gustav":"May have been replaced by La Petite Lulu; check before going."}
for r in data:
    if r["id"] in FLAG:
        r["confidence"]="low"
        if FLAG[r["id"]] not in (r.get("notes") or ""): r["notes"]=((r.get("notes") or "")+" "+FLAG[r["id"]]).strip()
js = json.dumps(data, ensure_ascii=False, separators=(",", ":")).replace("<", "\\u003c")
s = s[:m.start(2)] + js + s[m.end(2):]
open(p, "w").write(s)
print(f"{len(data)} restaurants, {found} with ratings")
