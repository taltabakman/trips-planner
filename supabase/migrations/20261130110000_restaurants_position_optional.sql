-- A few mountain venues have no reliable position; they show in the list without a map marker.
alter table public.restaurants alter column lat drop not null, alter column lng drop not null;
