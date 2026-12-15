-- Streamlined Block Specific Operational Plan (BSOP / Annex M) & After Action Review.
create table if not exists plans.bsop (
  plan_id    int primary key references plans.plan on delete cascade,
  data       jsonb not null default '{}',
  aar        jsonb not null default '{}',
  status     text not null default 'draft',
  updated_at timestamptz not null default now(),
  updated_by text
);
