-- TCF question quality, measured from members' answers.
-- One row per question per completed exam attempt. Statistics per question
-- (how often it is answered correctly, whether stronger candidates do better
-- on it, which options are picked) are computed from these rows and stored on
-- the exam; exams with several bad questions are retired from rotation.

create table if not exists public.tcf_responses (
  id             bigserial primary key,
  attempt_id     uuid not null references public.tcf_attempts(id) on delete cascade,
  exam_id        uuid not null references public.tcf_exams(id) on delete cascade,
  section        text not null check (section in ('listening', 'structures', 'reading')),
  item_id        text not null,
  level          text not null,
  topic          text,
  given          smallint check (given between 0 and 3),   -- null = unanswered
  correct        boolean not null,
  -- the candidate's % in this section on the OTHER questions (for discrimination)
  rest_score     numeric not null,
  created_at     timestamptz not null default now(),
  unique (attempt_id, section, item_id)
);
create index if not exists tcf_responses_exam_idx on public.tcf_responses (exam_id, section, item_id);
alter table public.tcf_responses enable row level security;   -- server only, no policies

alter table public.tcf_exams add column if not exists item_stats     jsonb;
alter table public.tcf_exams add column if not exists retired_at     timestamptz;
alter table public.tcf_exams add column if not exists retired_reason text;
