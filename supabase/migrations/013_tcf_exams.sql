-- TCF mock exams.
--
-- tcf_exams holds every generated question set. They are shared: once an
-- exam exists, other members can take it instead of the AI generating a new
-- one. content keeps the answer key and transcripts, so it is only ever read
-- by the backend (service role); members get questions without answers.
--
-- tcf_attempts is one member sitting one exam: per-section start/submit
-- times, the answers given, and the results once graded.

create table if not exists public.tcf_exams (
  id           uuid primary key default gen_random_uuid(),
  band         text not null check (band in ('foundation', 'standard', 'advanced')),
  focus        text[] not null default '{}',     -- grammar topics a targeted exam leans on
  status       text not null default 'generating' check (status in ('generating', 'ready', 'failed')),
  content      jsonb,
  error        text,
  times_taken  integer not null default 0,
  created_at   timestamptz not null default now(),
  ready_at     timestamptz
);

create index if not exists tcf_exams_ready_idx on public.tcf_exams (band, status, created_at desc);

create table if not exists public.tcf_attempts (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references public.profiles(id) on delete cascade,
  exam_id       uuid not null references public.tcf_exams(id) on delete cascade,
  session       text not null check (session in ('balanced', 'targeted')),
  status        text not null default 'preparing'
                  check (status in ('preparing', 'in_progress', 'grading', 'completed', 'failed')),
  sections      jsonb not null default '{}'::jsonb,
  results       jsonb,
  created_at    timestamptz not null default now(),
  completed_at  timestamptz
);

create index if not exists tcf_attempts_user_idx on public.tcf_attempts (user_id, created_at desc);
create index if not exists tcf_attempts_exam_idx on public.tcf_attempts (exam_id);

-- Backend only (service role bypasses RLS); no client policies on purpose.
alter table public.tcf_exams    enable row level security;
alter table public.tcf_attempts enable row level security;

-- Listening recordings, generated once per exam and reused by everyone.
insert into storage.buckets (id, name, public)
values ('tcf-audio', 'tcf-audio', false)
on conflict (id) do nothing;

-- How many members have sat an exam (used to spread members across exams)
create or replace function public.tcf_increment_taken(p_exam uuid)
returns void language sql security definer set search_path = public as $$
  update public.tcf_exams set times_taken = times_taken + 1 where id = p_exam;
$$;
revoke all on function public.tcf_increment_taken(uuid) from public, anon, authenticated;
