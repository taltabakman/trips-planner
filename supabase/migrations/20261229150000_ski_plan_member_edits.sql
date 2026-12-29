-- Members can change a ski day (through Ask AI, with their own token). The rows themselves are still created only by the
-- ski-plan function, so members get update on the plan and nothing else. A changed day carries plan.by = 'group' and
-- the function leaves it alone.
grant update (plan, updated_at) on public.ski_plan to authenticated;
create policy "trip ski plan: change" on public.ski_plan for update to authenticated
  using ((select private.is_trip_member(trip_id)))
  with check ((select private.is_trip_member(trip_id)));
alter table public.ski_plan add constraint ski_plan_shape
  check (jsonb_typeof(plan -> 'pick') = 'object' and jsonb_typeof(plan -> 'alternative') = 'object' and pg_column_size(plan) < 30000);
