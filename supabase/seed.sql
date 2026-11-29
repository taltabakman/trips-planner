-- Trip data for a fresh database. Restaurants are loaded separately from
-- build/restaurants_final.json (one row per restaurant, the full record in `data`).
-- Members are added by email; use the address each person signs in with.

insert into public.trips (name, start_date, end_date, resort, max_walk)
values ('Tignes ski trip', '2027-01-02', '2027-01-09',
        '{"name":"Ynycio (560 rue du Val Claret)","lat":45.45336,"lng":6.89987}', 15);

-- insert into public.trip_members (trip_id, email, role)
-- select id, 'you@example.com', 'owner' from public.trips;
