-- On-the-slopes venues and a lunch slot per day.
alter table public.restaurants
  add column zone text not null default 'village' check (zone in ('village','slope'));

alter table public.plan_nights
  add column meal text not null default 'dinner' check (meal in ('lunch','dinner'));
alter table public.plan_nights drop constraint plan_nights_pkey;
alter table public.plan_nights add primary key (trip_id, night, meal);

-- Dinners: start_date .. end_date-1 (no dinner on departure day). Lunches: start_date .. end_date.
create or replace function private.check_night() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.trips t where t.id = new.trip_id
                 and new.night >= t.start_date
                 and (new.night < t.end_date or (new.meal = 'lunch' and new.night = t.end_date))) then
    raise exception '% on % is outside the trip', new.meal, new.night;
  end if;
  new.updated_by := auth.uid();
  return new;
end $$;
