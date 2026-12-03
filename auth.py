"""Users, password hashing and sessions (cookie)."""
import hashlib
import hmac
import logging
import os
import re
import secrets
from datetime import datetime, timedelta, timezone

from fastapi import Depends, HTTPException, Request

import db

COOKIE = "rx_session"
SESSION_DAYS = 14
ROLES = ["viewer", "planner", "burn_boss", "admin"]
LINK_MINUTES = 15
LINKS_PER_HOUR = 5
NEXT_PATHS = ("/", "/m")
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
log = logging.getLogger("rx.auth")


def hash_pw(pw: str) -> str:
    salt = os.urandom(16)
    h = hashlib.scrypt(pw.encode(), salt=salt, n=2**14, r=8, p=1)
    return "scrypt$" + salt.hex() + "$" + h.hex()


def check_pw(pw: str, stored: str) -> bool:
    try:
        _, salt, h = stored.split("$")
        test = hashlib.scrypt(pw.encode(), salt=bytes.fromhex(salt), n=2**14, r=8, p=1)
        return hmac.compare_digest(test.hex(), h)
    except Exception:
        return False


def create_user(username, display_name, role, password, email=None):
    """Add or update a user. An empty password means email-link sign-in only."""
    if role not in ROLES:
        raise ValueError(f"role must be one of {ROLES}")
    email = norm_email(email) if email else None
    with db.tx() as c:
        c.execute("""insert into meta.app_user (username, display_name, role, pw_hash, email) values (%s,%s,%s,%s,%s)
                     on conflict (username) do update set display_name = excluded.display_name,
                       role = excluded.role, pw_hash = excluded.pw_hash,
                       email = coalesce(excluded.email, meta.app_user.email), active = true""",
                  (username, display_name, role, hash_pw(password) if password else None, email))


def set_email(username, email):
    with db.tx() as c:
        r = c.execute("update meta.app_user set email = %s where username = %s returning id",
                      (norm_email(email) if email else None, username)).fetchone()
    if not r:
        raise ValueError(f"no user {username}")


def new_session(user_id):
    token = secrets.token_urlsafe(32)
    with db.tx() as c:
        c.execute("delete from meta.session where expires_at < now()")
        c.execute("insert into meta.session (token, user_id, expires_at) values (%s,%s,%s)",
                  (token, user_id, datetime.now(timezone.utc) + timedelta(days=SESSION_DAYS)))
    return token


def login(username, password):
    u = db.one("select * from meta.app_user where username = %s and active", (username,))
    if not u or not u["pw_hash"] or not check_pw(password, u["pw_hash"]):
        return None
    return new_session(u["id"])


# --- email sign-in links -------------------------------------------------------------
def norm_email(e: str) -> str:
    e = (e or "").strip().lower()
    if not EMAIL_RE.match(e):
        raise ValueError("not an email address")
    return e


def signup_domains():
    """RX_SIGNUP_DOMAINS=forces.gc.ca,ecn.forces.gc.ca lets anyone at those domains get a viewer account."""
    return [d.strip().lower().lstrip("@") for d in os.environ.get("RX_SIGNUP_DOMAINS", "").split(",") if d.strip()]


def _hash(token):
    return hashlib.sha256(token.encode()).hexdigest()


def create_link(email, next_path="/", ip=None):
    """A one-time sign-in token for `email`, or None if that address may not sign in.
    The caller emails it; the answer to the browser is the same either way."""
    try:
        email = norm_email(email)
    except ValueError:
        return None
    u = db.one("select id from meta.app_user where lower(email) = %s and active", (email,))
    if not u and email.rsplit("@", 1)[1] not in signup_domains():
        log.info("sign-in link refused for %s (no account)", email)
        return None
    recent = db.one("""select count(*) n from meta.login_link
                       where lower(email) = %s and created_at > now() - interval '1 hour'""", (email,))["n"]
    if recent >= LINKS_PER_HOUR:
        log.warning("sign-in link rate limit hit for %s", email)
        return None
    token = secrets.token_urlsafe(32)
    with db.tx() as c:
        c.execute("delete from meta.login_link where expires_at < now() - interval '1 day'")
        c.execute("""insert into meta.login_link (token_hash, email, user_id, next_path, expires_at, ip)
                     values (%s,%s,%s,%s,%s,%s)""",
                  (_hash(token), email, u["id"] if u else None, next_path if next_path in NEXT_PATHS else "/",
                   datetime.now(timezone.utc) + timedelta(minutes=LINK_MINUTES), ip))
    return token


def redeem_link(token):
    """Use a sign-in token once. Returns (session_token, next_path) or None."""
    with db.tx() as c:
        link = c.execute("""update meta.login_link set used_at = now()
                            where token_hash = %s and used_at is null and expires_at > now()
                            returning email, user_id, next_path""", (_hash(token or ""),)).fetchone()
        if not link:
            return None
        uid = link["user_id"]
        if uid is None:   # self-signup domain, first sign-in: viewer account named after the address
            if link["email"].rsplit("@", 1)[1] not in signup_domains():
                return None
            local = link["email"].split("@")[0]
            name = " ".join(w.capitalize() for w in re.split(r"[._-]+", local) if w) or link["email"]
            uid = c.execute("""insert into meta.app_user (username, display_name, role, email) values (%s,%s,'viewer',%s)
                               on conflict (username) do update set email = excluded.email returning id""",
                            (link["email"], name, link["email"])).fetchone()["id"]
            log.info("new viewer account for %s", link["email"])
        active = c.execute("select active from meta.app_user where id = %s", (uid,)).fetchone()
        if not active or not active["active"]:
            return None
        # one link signs you in; any others still outstanding for this address stop working
        c.execute("update meta.login_link set used_at = now() where lower(email) = %s and used_at is null", (link["email"],))
    return new_session(uid), link["next_path"]


def logout(token):
    with db.tx() as c:
        c.execute("delete from meta.session where token = %s", (token,))


def current_user(request: Request):
    token = request.cookies.get(COOKIE)
    if not token:
        raise HTTPException(401, "login required")
    u = db.one("""select u.id, u.username, u.display_name, u.role from meta.session s
                  join meta.app_user u on u.id = s.user_id
                  where s.token = %s and s.expires_at > now() and u.active""", (token,))
    if not u:
        raise HTTPException(401, "login required")
    return u


def require(role):
    """Dependency: the user must hold `role` or higher."""
    need = ROLES.index(role)

    def dep(user=Depends(current_user)):
        if ROLES.index(user["role"]) < need:
            raise HTTPException(403, f"needs the {role} role")
        return user
    return dep
