-- A missing key made the first version of this check null, which counts as passed.
alter table public.ski_plan drop constraint ski_plan_shape;
alter table public.ski_plan add constraint ski_plan_shape
  check ((jsonb_typeof(plan -> 'pick') = 'object' and jsonb_typeof(plan -> 'alternative') = 'object' and pg_column_size(plan) < 30000) is true);
