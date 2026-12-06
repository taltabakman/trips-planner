-- A free-text comment on each planned meal (table, who booked it…) and the reservation time,
-- shared with the group. Both are cleared when the meal's restaurant changes, like the booking ticks.
alter table public.plan_nights
  add column note text check (char_length(note) <= 500);
alter table public.plan_nights add column res_time time;
