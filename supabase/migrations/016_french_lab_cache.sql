-- Reusable, validated exercises for the Learn French lab (reading, dictation,
-- vocabulary quizzes). Generated once by the AI, reviewed, then served to
-- other members, so most requests cost no AI call.

create table if not exists public.french_lab_cache (
  id          bigserial primary key,
  kind        text not null,                 -- 'reading' | 'dictation' | 'vocab'
  level       text not null check (level in ('A1', 'A2', 'B1', 'B2', 'C1', 'C2')),
  variant     text not null default '',      -- mode / focus / formats
  payload     jsonb not null,
  served      integer not null default 0,
  created_at  timestamptz not null default now()
);
create index if not exists french_lab_cache_key_idx on public.french_lab_cache (kind, level, variant, created_at desc);
alter table public.french_lab_cache enable row level security;   -- server only

create or replace function public.french_lab_served(p_id bigint)
returns void language sql security definer set search_path = public as $$
  update public.french_lab_cache set served = served + 1 where id = p_id;
$$;
revoke all on function public.french_lab_served(bigint) from public, anon, authenticated;
