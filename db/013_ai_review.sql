-- rx: AI review and drafting. Additive only: no existing table is changed.
-- The AI never writes to plans.element. It writes suggestions here; a person accepts, edits or
-- dismisses each one, and accepting saves a normal element revision under that person's name.
create schema if not exists ai;

-- One call to the model. Keeps exactly what was sent, so it is always possible to show what left
-- the server (the DND sign-off question), and what it cost.
create table ai.run (
  id            bigserial primary key,
  kind          text not null check (kind in ('field_review', 'element_draft', 'appendix_b')),
  plan_id       int references plans.plan on delete set null,
  element_code  text references plans.element_def,      -- element drafted or reviewed, if one
  visit_id      uuid references field.visit on delete set null,
  model         text not null,
  rules_version text not null,                          -- version of the prompt and checks used
  input_hash    text not null,                          -- same inputs, same hash: no repeat calls
  sent          jsonb not null,                         -- the request as sent, after scrubbing
  input_tokens  int,
  output_tokens int,
  cost_usd      numeric(8,4),
  status        text not null default 'ok' check (status in ('ok', 'error')),
  error         text,
  requested_by  text not null,
  created_at    timestamptz not null default now()
);
create index on ai.run (plan_id, kind);
create index on ai.run (input_hash);

-- One thing for a person to decide on.
create table ai.suggestion (
  id            bigserial primary key,
  run_id        bigint references ai.run on delete set null,   -- null for rule-based checks
  source        text not null check (source in ('rule', 'model')),
  kind          text not null check (kind in (
                  'field_framing',   -- a field entry rewritten so it can be acted on
                  'element_draft',   -- proposed content for one element section
                  'checklist')),     -- an Appendix B technical review finding
  plan_id       int references plans.plan on delete cascade,
  element_code  text references plans.element_def,      -- the element this belongs in
  section_key   text,                                   -- the section within that element
  record_id     uuid references field.record on delete cascade,   -- the field entry, for field_framing
  checklist_item text,                                  -- the Appendix B item, for checklist
  finding       text check (finding in ('meets', 'concern', 'missing')),   -- for checklist
  original      text,                                   -- what was written, for comparison
  proposed      jsonb,                                  -- the suggested text or structured form content
  rationale     text,                                   -- why, in one or two sentences
  cites         jsonb not null default '[]',            -- [{ref: "PMS 484-1 Element 16", note}] or PMS 424 element
  status        text not null default 'pending' check (status in ('pending', 'accepted', 'edited', 'dismissed', 'stale')),
  decided_by    text,
  decided_at    timestamptz,
  decision_note text,
  element_rev_id bigint references plans.element_rev on delete set null,  -- the revision an acceptance made
  created_at    timestamptz not null default now()
);
create index on ai.suggestion (plan_id, status);
create index on ai.suggestion (record_id);
-- A suggestion becomes 'stale' when the section or entry it was based on is edited afterwards;
-- it stays in the record but is no longer offered.
