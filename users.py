"""User accounts from the browser: admins add people, change roles, reset passwords and turn
accounts off; everyone can change their own password. The command line (manage.py create-user)
still works and is the way in if no admin can sign in."""
import json

from fastapi import APIRouter, Body, Depends, HTTPException

import auth
import db

router = APIRouter()
MIN_PW = 10
FIELDS = "id, username, display_name, role, active, created_at, last_login_at, updated_at, updated_by"


def _user(uid):
    u = db.one(f"select {FIELDS} from meta.app_user where id = %s", (uid,))
    if not u:
        raise HTTPException(404, "no such user")
    return u


def _check_pw(pw):
    if not isinstance(pw, str) or len(pw) < MIN_PW:
        raise HTTPException(400, f"password must be at least {MIN_PW} characters")


def _event(c, uid, action, by, detail=None):
    c.execute("insert into meta.user_event (user_id, action, detail, by_user) values (%s,%s,%s,%s)",
              (uid, action, json.dumps(detail or {}), by))


def _other_active_admins(c, uid):
    return c.execute("select count(*) as n from meta.app_user where role = 'admin' and active and id <> %s",
                     (uid,)).fetchone()["n"]


@router.get("/api/users")
def users_list(user=Depends(auth.require("admin"))):
    return {"roles": auth.ROLES, "min_password": MIN_PW, "me": user["id"],
            "users": db.all(f"select {FIELDS} from meta.app_user order by active desc, lower(display_name)")}


@router.post("/api/users")
def user_add(body: dict = Body(...), user=Depends(auth.require("admin"))):
    username = (body.get("username") or "").strip().lower()
    name = (body.get("display_name") or "").strip() or username
    role = body.get("role") or "viewer"
    if not username or not username.replace(".", "").replace("-", "").replace("_", "").isalnum():
        raise HTTPException(400, "username: letters, numbers, dots, dashes or underscores")
    if role not in auth.ROLES:
        raise HTTPException(400, f"role must be one of {auth.ROLES}")
    _check_pw(body.get("password"))
    with db.tx() as c:
        if c.execute("select 1 from meta.app_user where username = %s", (username,)).fetchone():
            raise HTTPException(409, f"the username {username} is already taken")
        u = c.execute(f"""insert into meta.app_user (username, display_name, role, pw_hash, updated_at, updated_by)
                          values (%s,%s,%s,%s, now(), %s) returning {FIELDS}""",
                      (username, name, role, auth.hash_pw(body["password"]), user["username"])).fetchone()
        _event(c, u["id"], "created", user["username"], {"role": role})
    return u


@router.put("/api/users/{uid}")
def user_edit(uid: int, body: dict = Body(...), user=Depends(auth.require("admin"))):
    old = _user(uid)
    name = (body.get("display_name") or old["display_name"]).strip()
    role = body.get("role", old["role"])
    active = bool(body.get("active", old["active"]))
    if role not in auth.ROLES:
        raise HTTPException(400, f"role must be one of {auth.ROLES}")
    with db.tx() as c:
        # Never leave rx without an admin who can sign in.
        if old["role"] == "admin" and old["active"] and (role != "admin" or not active) and _other_active_admins(c, uid) == 0:
            raise HTTPException(400, "this is the only active admin: make someone else an admin first")
        if uid == user["id"] and not active:
            raise HTTPException(400, "you can't turn off your own account")
        u = c.execute(f"""update meta.app_user set display_name=%s, role=%s, active=%s, updated_at=now(), updated_by=%s
                          where id=%s returning {FIELDS}""", (name, role, active, user["username"], uid)).fetchone()
        if not active:
            c.execute("delete from meta.session where user_id = %s", (uid,))   # signs them out everywhere
        changes = {k: [old[k], u[k]] for k in ("display_name", "role") if old[k] != u[k]}
        if changes:
            _event(c, uid, "edited", user["username"], changes)
        if old["active"] != active:
            _event(c, uid, "reactivated" if active else "deactivated", user["username"])
    return u


@router.post("/api/users/{uid}/password")
def user_reset_password(uid: int, body: dict = Body(...), user=Depends(auth.require("admin"))):
    _user(uid)
    _check_pw(body.get("password"))
    with db.tx() as c:
        c.execute("update meta.app_user set pw_hash=%s, updated_at=now(), updated_by=%s where id=%s",
                  (auth.hash_pw(body["password"]), user["username"], uid))
        if uid != user["id"]:
            c.execute("delete from meta.session where user_id = %s", (uid,))
        _event(c, uid, "password_reset", user["username"])
    return {"ok": True}


@router.get("/api/users/{uid}/history")
def user_history(uid: int, user=Depends(auth.require("admin"))):
    _user(uid)
    return db.all("select action, detail, by_user, at from meta.user_event where user_id = %s order by at desc limit 50", (uid,))


@router.put("/api/me/profile")
def my_profile(body: dict = Body(...), user=Depends(auth.current_user)):
    name = (body.get("display_name") or "").strip()
    if not name:
        raise HTTPException(400, "full name cannot be blank")
    with db.tx() as c:
        old = c.execute("select display_name from meta.app_user where id = %s", (user["id"],)).fetchone()
        u = c.execute(f"update meta.app_user set display_name=%s, updated_at=now(), updated_by=%s where id=%s returning {FIELDS}",
                      (name, user["username"], user["id"])).fetchone()
        if old and old["display_name"] != name:
            _event(c, user["id"], "edited", user["username"], {"display_name": [old["display_name"], name]})
    return u


@router.post("/api/me/password")
def my_password(body: dict = Body(...), user=Depends(auth.current_user)):
    u = db.one("select pw_hash from meta.app_user where id = %s", (user["id"],))
    if not auth.check_pw(body.get("current") or "", u["pw_hash"]):
        raise HTTPException(400, "your current password is not right")
    _check_pw(body.get("password"))
    with db.tx() as c:
        c.execute("update meta.app_user set pw_hash=%s, updated_at=now(), updated_by=%s where id=%s",
                  (auth.hash_pw(body["password"]), user["username"], user["id"]))
        _event(c, user["id"], "password_changed", user["username"])
    return {"ok": True}
