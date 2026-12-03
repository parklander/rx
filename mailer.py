"""Outgoing email (SMTP). Settings come from /etc/rx.env:

    RX_SMTP_HOST      smtp server; if unset, mail is not sent and the message is logged instead (local dev)
    RX_SMTP_PORT      default 587
    RX_SMTP_SECURITY  starttls (default) | ssl | none
    RX_SMTP_USER, RX_SMTP_PASSWORD   optional
    RX_MAIL_FROM      e.g. "rx <no-reply@rtams.ca>"
"""
import logging
import os
import smtplib
import ssl
from email.message import EmailMessage

log = logging.getLogger("rx.mail")


def send(to: str, subject: str, text: str, html: str | None = None):
    host = os.environ.get("RX_SMTP_HOST")
    sender = os.environ.get("RX_MAIL_FROM", "rx <no-reply@localhost>")
    if not host:
        log.warning("RX_SMTP_HOST not set; not sending. To: %s  Subject: %s\n%s", to, subject, text)
        return
    msg = EmailMessage()
    msg["From"], msg["To"], msg["Subject"] = sender, to, subject
    msg.set_content(text)
    if html:
        msg.add_alternative(html, subtype="html")
    port = int(os.environ.get("RX_SMTP_PORT", "587"))
    security = os.environ.get("RX_SMTP_SECURITY", "starttls").lower()
    user, pw = os.environ.get("RX_SMTP_USER"), os.environ.get("RX_SMTP_PASSWORD")
    ctx = ssl.create_default_context()
    if security == "ssl":
        s = smtplib.SMTP_SSL(host, port, context=ctx, timeout=20)
    else:
        s = smtplib.SMTP(host, port, timeout=20)
    with s:
        if security == "starttls":
            s.starttls(context=ctx)
        if user:
            s.login(user, pw or "")
        s.send_message(msg)
    log.info("sent '%s' to %s", subject, to)
