-- Saved conversations with the trip assistant. Each person sees only their own chats.
create table public.chat_sessions (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips on delete cascade,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  title text not null default 'New chat' check (char_length(title) <= 120),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.chat_sessions (user_id, updated_at desc);
create index on public.chat_sessions (trip_id);

create table public.chat_messages (
  id bigint generated always as identity primary key,
  session_id uuid not null references public.chat_sessions on delete cascade,
  role text not null check (role in ('user','assistant')),
  content text not null check (char_length(content) <= 20000),
  changed boolean not null default false,
  created_at timestamptz not null default now()
);
create index on public.chat_messages (session_id, id);

create function private.owns_session(s uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.chat_sessions c where c.id = s and c.user_id = auth.uid());
$$;
revoke all on function private.owns_session(uuid) from public, anon;
grant execute on function private.owns_session(uuid) to authenticated;

alter table public.chat_sessions enable row level security;
alter table public.chat_messages enable row level security;
revoke all on public.chat_sessions, public.chat_messages from anon, authenticated;
grant select, insert, delete on public.chat_sessions to authenticated;
grant update (title, updated_at) on public.chat_sessions to authenticated;
grant select, insert, delete on public.chat_messages to authenticated;

create policy "own chats: read" on public.chat_sessions for select to authenticated
  using (user_id = (select auth.uid()) and (select private.is_trip_member(trip_id)));
create policy "own chats: create" on public.chat_sessions for insert to authenticated
  with check (user_id = (select auth.uid()) and (select private.is_trip_member(trip_id)));
create policy "own chats: rename" on public.chat_sessions for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "own chats: delete" on public.chat_sessions for delete to authenticated
  using (user_id = (select auth.uid()));
create policy "own messages: read" on public.chat_messages for select to authenticated
  using ((select private.owns_session(session_id)));
create policy "own messages: add" on public.chat_messages for insert to authenticated
  with check ((select private.owns_session(session_id)));
create policy "own messages: delete" on public.chat_messages for delete to authenticated
  using ((select private.owns_session(session_id)));
