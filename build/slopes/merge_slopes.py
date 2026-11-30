"""Merge the slope research files into one cleaned list for the `restaurants` table (zone = 'slope')."""
import json, os, re, sys

D = os.path.dirname(os.path.abspath(__file__))
TYPES = {"Table service", "Self-service", "Bar / après-ski", "Snack & take-away"}
CATS = {"Savoyard", "French & bistro", "Fine dining", "Italian & pizza", "Burgers & pub", "Grill & steak",
        "Crêpes", "World food", "Café & light", "Après-ski"}
https = lambda u: u if isinstance(u, str) and u.startswith("https://") else None

# Village restaurants already in the main list, and plain village places the research flagged.
EXCLUDE = {"la-ferme-des-3-capucines", "o-1800"}
VILLAGE_IDS = {r["id"] for r in json.load(open(os.path.join(D, "..", "restaurants_final.json")))}
out, seen = [], set(VILLAGE_IDS)
for f in ("research_tignes.json", "research_valdisere.json"):
    if not os.path.exists(os.path.join(D, f)):
        print("missing", f, file=sys.stderr); continue
    for r in json.load(open(os.path.join(D, f))):
        rid = re.sub(r"[^a-z0-9-]+", "-", str(r["id"]).lower()).strip("-")
        if rid in EXCLUDE:
            continue
        if rid in seen:
            rid = "slope-" + rid
        seen.add(rid)
        lat, lng = r.get("lat"), r.get("lng")
        ok_pos = isinstance(lat, (int, float)) and isinstance(lng, (int, float)) and 45.35 < lat < 45.55 and 6.8 < lng < 7.1
        rating = r.get("rating")
        if not (isinstance(rating, dict) and isinstance(rating.get("value"), (int, float)) and 0 < rating["value"] <= 5):
            rating = None
        else:
            rating = {"value": round(float(rating["value"]), 1), "count": rating.get("count"), "source": rating.get("source"),
                      "url": https(rating.get("url")), "rank": rating.get("rank_note")}
        out.append({
            "id": rid, "name": r["name"], "side": r.get("side"), "sector": r.get("sector"),
            "village": r.get("side"),  # keeps older export code happy
            "lat": round(lat, 5) if ok_pos else None, "lng": round(lng, 5) if ok_pos else None,
            "altitude_m": r.get("altitude_m") if isinstance(r.get("altitude_m"), int) else None,
            "type": r.get("type") if r.get("type") in TYPES else None,
            "categories": [c for c in (r.get("categories") or []) if c in CATS],
            "cuisine": r.get("cuisine"), "price": r.get("price") if r.get("price") in ("€", "€€", "€€€", "€€€€") else None,
            "meals": [m for m in (r.get("meals") or ["lunch"]) if m in ("lunch", "apres", "dinner")],
            "description": r.get("description"), "signature": r.get("signature") or [],
            "access": r.get("access"), "pedestrian_access": r.get("pedestrian_access"),
            "website": https(r.get("website")), "booking_url": https(r.get("booking_url")),
            "booking_method": r.get("booking_method"), "phone": r.get("phone"),
            "book_ahead": bool(r.get("book_ahead")), "hours": r.get("hours"), "notes": r.get("notes"),
            "confidence": r.get("confidence") or "medium", "rating": rating,
        })
json.dump(out, open(os.path.join(D, "slopes_final.json"), "w"), ensure_ascii=False, indent=1)
print(len(out), "venues;", sum(1 for r in out if r["lat"] is None), "without position;",
      sum(1 for r in out if not r["rating"]), "without rating;", sum(1 for r in out if not r["type"]), "without type",
      file=sys.stderr)
