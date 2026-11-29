# Trips planner: Tignes Table Planner

Restaurant planner for a ski week in Tignes, 2–9 Jan 2027. It lists restaurants within walking distance of the accommodation, shows them on a map with ratings and booking links, and keeps a shared dinner plan for each night.

## How it works

- **`site/`** is the whole app: a static `index.html` plus `basemap.json`, which holds OpenStreetMap roads, buildings and lifts for the map. Any static host can serve it.
- **Supabase** stores the data: restaurants, the trip, the members, the dinner plan and the favourites.
  - People sign in with an email link. Row-level security only lets in emails listed in `trip_members`.
  - Changes reach everyone on the trip live.
- The key in `index.html` is Supabase's public key, which is meant to be visible. The access rules are what protect the data.

## Run locally

```bash
python3 -m http.server 8130 --bind 127.0.0.1 --directory site
```

Open http://localhost:8130. The sign-in link only works if `http://localhost:8130/**` is listed under **Authentication → URL Configuration → Redirect URLs** in Supabase.

## Database

- `supabase/migrations/` holds the schema, the access rules and the live-update setup.
- `supabase/seed.sql` creates the trip.
- To add someone to the trip:

```sql
insert into public.trip_members (trip_id, email) select id, 'friend@example.com' from public.trips;
```

## Data build

`build/` contains the restaurant research and the scripts used to assemble it:
- `restaurants_final.json` is what was loaded into the `restaurants` table.
- Walking times use the straight-line distance × 1.3 at 4.2 km/h.
- Ratings and booking links are a snapshot from November 2026.
- `merge.py` is the one-off script that added categories and ratings. It ran against an earlier single-file version of the page.
