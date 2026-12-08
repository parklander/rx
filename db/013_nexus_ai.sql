-- rx: Objectives-Prescription-Assessment Nexus & AI planning assistant.
-- Additive only: lives beside plans.element so existing plans and migrations stay untouched.

create table if not exists plans.nexus (
  plan_id    int primary key references plans.plan on delete cascade,
  intent     text,
  objectives jsonb not null default '[]',
  brief      jsonb not null default '{}',
  updated_at timestamptz not null default now(),
  updated_by text
);

create table if not exists plans.ai_review (
  id         bigserial primary key,
  plan_id    int not null references plans.plan on delete cascade,
  kind       text not null default 'audit' check (kind in ('audit', 'draft_nexus', 'brief')),
  provider   text,
  model      text,
  score      text,
  summary    text,
  findings   jsonb not null default '[]',
  raw_output jsonb,
  created_at timestamptz not null default now(),
  created_by text
);
create index if not exists ai_review_plan_idx on plans.ai_review (plan_id, created_at desc);
