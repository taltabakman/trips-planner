#!/usr/bin/env python3
"""Draws the ski plan's routes: site/ski_routes.json, one route per area in supabase/functions/ski-plan/areas.ts.

Run from the repo root: python3 build/slopes/build_routes.py
Each area lists its lifts in the order they are taken. Between two lifts the script finds the easiest way down in the
OpenStreetMap piste data: blue before red, never black. Grand Huit links Val Claret to Le Lac. Keep PLAN in step with the texts in areas.ts.
"""
import collections, heapq, json, math

VC, BOISSES, DAILLE = (45.4555, 6.9005), (45.4981, 6.9234), (45.4608, 6.9638)
FORNET = (45.4504, 7.0116)
# start, lifts, end. A start other than Val Claret is reached by bus.
PLAN = {
    "grande-motte": (VC, ["Perce-Neige", ("Vanoise", 3), "Perce-Neige", ("Vanoise", 2), "Perce-Neige"], VC),
    "palet": (VC, ["Tichot", ("Grattalu", 4), "Tichot", ("Grattalu", 4), "Bollin", ("Fresse", 2)], VC),
    "aiguille-percee": (VC, ["Tichot", "Grand Huit", ("Aiguille Percée", 3), "TCD8", "TCD10", "Aiguille Rouge", ("Chaudannes", 2), "Paquis", "Bollin", "Fresse"], VC),
    "le-lac": (VC, ["Tichot", "Grand Huit", ("Palafour", 3), ("Chaudannes", 3), "Paquis", "Bollin", "Fresse"], VC),
    "brevieres": (VC, ["Tichot", "Grand Huit", "Chaudannes"] + ["TCD8", "TCD10", "Aiguille Rouge"] * 3 + ["Paquis"], VC),
    "brevieres-bus": (BOISSES, [("TCD8", 6)], BOISSES),
    "la-daille": (VC, ["Tufs", ("Daille", 6), "Tommeuses", "Bollin", "Fresse"], VC),
    "la-daille-bus": (DAILLE, [("Daille", 5)], DAILLE),
    "bellevarde": (VC, ["Tufs", ("Marmottes", 2), ("Olympique", 2), "Daille", "Marmottes", "Tommeuses"], VC),
    "solaise": (VC, ["Tufs", "Marmottes", "Solaise", ("Madeleine Express", 3), "Solaise", "Madeleine Express", "Olympique", "Tommeuses"], VC),
    "le-fornet": (VC, ["Tufs", "Marmottes", "Solaise", "Laisinant", ("Vallon", 2), "Leissières", "Olympique", "Tommeuses"], VC),
    "fornet-woods": (FORNET, [("Fornet", 5)], FORNET),
    "val-claret": (VC, ["Bollin", "Fresse", ("Tichot", 2)], VC),
}
NAMES = {"TCD8": "Brévières gondola", "TCD10": "Boisses gondola", "Aiguille Rouge": "Aiguille Rouge chair", "Perce-Neige": "Perce-Neige funicular", "Vallon": "Vallon de l’Iseran gondola",
         "Daille": "La Daille gondola", "Olympique": "Olympique gondola", "Solaise": "Solaise gondola", "Fornet": "Le Fornet cable car", "Madeleine Express": "Madeleine chair", "Marmottes": "Marmottes chair"}
# OpenStreetMap way 30721456; not in osm_pistes.json, which holds only aerial lifts.
FUNICULAR = [[45.4519623, 6.8988963], [45.4382501, 6.9020588], [45.4380024, 6.9021055], [45.4377838, 6.902131], [45.4372989, 6.9021612], [45.4372661, 6.9021555], [45.4372307, 6.9021493], [45.437202, 6.9021435], [45.4371676, 6.9021387], [45.4364242, 6.9021578], [45.4363824, 6.9021588], [45.4363398, 6.9021644], [45.4363092, 6.9021751], [45.4362673, 6.9021898], [45.4359045, 6.9021562], [45.4357996, 6.9021423], [45.4356139, 6.9021009], [45.4349748, 6.9019101], [45.434078, 6.9015082], [45.4335321, 6.9012635], [45.4324586, 6.9006692], [45.4323237, 6.9005845], [45.4321859, 6.9004694], [45.4239024, 6.8918523]]
KIND = {"novice": "pg", "easy": "pb", "intermediate": "pr"}
COST = {"pg": 1.0, "pb": 1.0, "pr": 1.35}
JOIN = 80  # metres: pistes and lift stations don't always share a point


def dist(a, b):
    return math.hypot((a[0] - b[0]) * 111000, (a[1] - b[1]) * 78000)


runs, lifts = [], {"Perce-Neige": [tuple(p) for p in FUNICULAR]}
for e in json.load(open("build/slopes/osm_pistes.json"))["elements"]:
    t, g = e.get("tags", {}), e.get("geometry")
    if not g:
        continue
    pts = [(p["lat"], p["lon"]) for p in g]
    if t.get("aerialway") in ("chair_lift", "gondola", "cable_car"):
        lifts[t.get("name", "?")] = pts
    elif t.get("piste:type") == "downhill" and t.get("piste:difficulty") in KIND:
        runs.append((KIND[t["piste:difficulty"]], t.get("piste:name") or t.get("name") or "", pts))


def lift(key):
    hit = [n for n in lifts if n == key] or [n for n in lifts if key.lower() in n.lower()]
    assert len(hit) == 1, (key, hit)
    return lifts[hit[0]]


def inside(p, ring):
    hit = False
    for a, b in zip(ring, ring[1:]):
        if (a[0] > p[0]) != (b[0] > p[0]) and p[1] < (b[1] - a[1]) * (p[0] - a[0]) / (b[0] - a[0]) + a[1]:
            hit = not hit
    return hit


def crosses(a, b, ring):
    """True if the straight line from a to b stays on the slope."""
    return all(inside((a[0] + (b[0] - a[0]) * t / 12, a[1] + (b[1] - a[1]) * t / 12), ring) for t in range(1, 12))


P, own, adj, cell = [], [], collections.defaultdict(list), collections.defaultdict(list)
for w, (k, _, pts) in enumerate(runs):
    for i, p in enumerate(pts):
        n = len(P)
        P.append(p); own.append(w)
        cell[int(p[0] * 1000), int(p[1] * 700)].append(n)
        if i and pts[0] != pts[-1]:
            adj[n - 1].append((n, dist(P[n - 1], p) * COST[k]))
    # A wide slope drawn as an outline: straight across it, not around its edge.
    if len(pts) > 3 and pts[0] == pts[-1]:
        ids = range(len(P) - len(pts), len(P))
        for a in ids:
            adj[a] += [(b, dist(P[a], P[b]) * COST[k] * 1.3) for b in ids if b != a and (abs(a - b) == 1 or crosses(P[a], P[b], pts))]


def near(p, r):
    cx, cy = int(p[0] * 1000), int(p[1] * 700)
    for x in range(cx - 3, cx + 4):
        for y in range(cy - 3, cy + 4):
            for j in cell[x, y]:
                if dist(p, P[j]) < r:
                    yield j, dist(p, P[j])


used = {}  # runs already skied that day: other ways down are preferred, so laps differ


def down(a, b):
    """The way on skis from a to b as [kind, name, points] pieces; "link" joins two lines that don't touch."""
    if dist(a, b) < 160:
        return [["link", "", [a, b]]]
    D, prev, q = {}, {}, []
    for j, d in near(a, 250):
        D[j] = d * 4
        heapq.heappush(q, (D[j], j))
    ends = dict(near(b, 250))
    best = (1e9, None)
    while q:
        c, i = heapq.heappop(q)
        if c > D[i]:
            continue
        if c >= best[0]:
            break
        if i in ends and c + ends[i] * 4 < best[0]:
            best = (c + ends[i] * 4, i)
        for j, l in [(j, l * (1 + .6 * used.get(own[j], 0))) for j, l in adj[i]] + [(j, d * 4 + 15) for j, d in near(P[i], JOIN) if own[j] != own[i]]:
            if c + l < D.get(j, 1e9):
                D[j], prev[j] = c + l, i
                heapq.heappush(q, (c + l, j))
    assert best[1] is not None, ("no way down", a, b)
    path = [best[1]]
    while path[-1] in prev:
        path.append(prev[path[-1]])
    path.reverse()
    for w in {own[n] for n in path}:
        used[w] = used.get(w, 0) + 1
    out, last = [], a
    for n in path:
        k, name, _ = runs[own[n]]
        if out and out[-1][3] == own[n]:
            out[-1][2].append(P[n])
        else:
            out.append([k, name, [last, P[n]], own[n]])
        last = P[n]
    out[-1][2].append(b)
    return [x[:3] for x in out]


res = {}
for area, (start, keys, end) in PLAN.items():
    at, segs = start, []
    used.clear()
    for key in [k for x in keys for k in ([x] if isinstance(x, str) else [x[0]] * x[1])]:
        L = lift(key)
        segs += down(at, L[0])
        segs.append(["lift", NAMES.get(key, key if "Fresse" not in key else "Fresse") + ("" if key in NAMES else " chair"), L])
        at = L[-1]
    segs += down(at, end)
    # Neighbouring pieces of the same colour become one line.
    out = []
    for k, n, pts in segs:
        if out and k != "lift" and out[-1][0] == k:
            out[-1][2] += pts
            if n and n not in out[-1][1]:
                out[-1][1].append(n)
        else:
            out.append([k, [n] if n else [], list(pts)])
    gap = max((dist(a, b) for s in out if s[0] != "lift" for a, b in zip(s[2], s[2][1:])), default=0)
    km = sum(dist(a, b) for x in out if x[0] != "lift" for a, b in zip(x[2], x[2][1:])) / 1000
    print(f"{area}: {km:.1f} km, longest step {gap:.0f} m: " + " > ".join(f"[{x[1][0]}]" if x[0] == "lift" else f"{x[0]} {'/'.join(x[1])}" for x in out))
    res[area] = {"start": start, "km": round(km), "segs": [[k, n[0] if k == "lift" else "", [[round(a, 5), round(b, 5)] for a, b in pts]] for k, n, pts in out]}
    if start != VC:
        res[area]["bus"] = 1
json.dump(res, open("site/ski_routes.json", "w"), ensure_ascii=False, separators=(",", ":"))
