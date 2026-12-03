-- Email sign-in links. A user can have a password, an email, or both.
alter table meta.app_user add column email text;
create unique index app_user_email_uq on meta.app_user (lower(email)) where email is not null;
alter table meta.app_user alter column pw_hash drop not null;

-- One-time sign-in links. Only a hash of the token is stored.
-- user_id is null when the link was sent to an address in an allowed self-signup domain
-- that has no account yet; the account is made when the link is used.
create table meta.login_link (
  token_hash text primary key,
  email      text not null,
  user_id    int references meta.app_user on delete cascade,
  next_path  text not null default '/',
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at    timestamptz,
  ip         text
);
create index login_link_email_idx on meta.login_link (lower(email), created_at);
