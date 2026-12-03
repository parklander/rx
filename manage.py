"""Admin commands.

    python manage.py create-user <username> <role> "<Display Name>" [email]
                         (prompts for a password; leave it blank for email-link sign-in only)
    python manage.py set-email <username> <email>      (lets that user sign in with an emailed link)
    python manage.py migrate
    python manage.py seed-demo
    python manage.py sync-habitat [--force] [--file CriticalHabitat.zip] [--dry-run]
    python manage.py sync-dem [--force] [--dry-run]
"""
import getpass
import sys

import auth
import db


def main():
    if len(sys.argv) < 2:
        print(__doc__)
        return
    cmd = sys.argv[1]
    if cmd == "migrate":
        import migrate
        migrate.migrate()
    elif cmd == "seed-demo":
        import seed_demo
        seed_demo.seed()
    elif cmd == "sync-habitat":
        import habitat_sync
        habitat_sync.main(sys.argv[2:])
    elif cmd == "sync-dem":
        import dem_sync
        dem_sync.main(sys.argv[2:])
    elif cmd == "create-user":
        username, role = sys.argv[2], sys.argv[3]
        name = sys.argv[4] if len(sys.argv) > 4 else username
        email = sys.argv[5] if len(sys.argv) > 5 else None
        prompt = "Password (blank = email link only): " if email else "Password: "
        pw = getpass.getpass(prompt) if sys.stdin.isatty() else sys.stdin.readline().strip()
        if not pw and not email:
            sys.exit("a user needs a password or an email")
        db.open_pool()
        auth.create_user(username, name, role, pw or None, email)
        db.pool.close()
        print("user", username, "saved with role", role, f"and email {email}" if email else "")
    elif cmd == "set-email":
        db.open_pool()
        auth.set_email(sys.argv[2], sys.argv[3])
        db.pool.close()
        print("email for", sys.argv[2], "set to", sys.argv[3])
    else:
        print(__doc__)


if __name__ == "__main__":
    main()
