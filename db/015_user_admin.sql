-- rx: user administration from the browser. Additive only.
alter table meta.app_user
  add column if not exists last_login_at timestamptz,
  add column if not exists updated_at    timestamptz,
  add column if not exists updated_by    text;

-- Who changed which account, and how. Passwords are never recorded.
create table if not exists meta.user_event (
  id         bigserial primary key,
  user_id    int not null references meta.app_user on delete cascade,
  action     text not null,        -- created | edited | password_reset | password_changed | deactivated | reactivated
  detail     jsonb not null default '{}',
  by_user    text not null,
  at         timestamptz not null default now()
);
create index if not exists user_event_user on meta.user_event (user_id, at desc);
