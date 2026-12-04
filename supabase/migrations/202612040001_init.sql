create table if not exists public.app_state (
  user_id uuid primary key references auth.users(id) on delete cascade,
  state jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
alter table public.app_state enable row level security;
drop policy if exists "app_state_select_own" on public.app_state;
create policy "app_state_select_own" on public.app_state for select to authenticated using (auth.uid() = user_id);
drop policy if exists "app_state_insert_own" on public.app_state;
create policy "app_state_insert_own" on public.app_state for insert to authenticated with check (auth.uid() = user_id);
drop policy if exists "app_state_update_own" on public.app_state;
create policy "app_state_update_own" on public.app_state for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "app_state_delete_own" on public.app_state;
create policy "app_state_delete_own" on public.app_state for delete to authenticated using (auth.uid() = user_id);

create table if not exists public.analysis_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  model text,
  status text not null,
  input_chars int,
  gap_count int default 0,
  topic_count int default 0,
  error text,
  created_at timestamptz not null default now()
);
alter table public.analysis_runs enable row level security;
drop policy if exists "analysis_runs_select_own" on public.analysis_runs;
create policy "analysis_runs_select_own" on public.analysis_runs for select to authenticated using (auth.uid() = user_id);
drop policy if exists "analysis_runs_insert_own" on public.analysis_runs;
create policy "analysis_runs_insert_own" on public.analysis_runs for insert to authenticated with check (auth.uid() = user_id);
create index if not exists analysis_runs_user_created_idx on public.analysis_runs (user_id, created_at desc);
