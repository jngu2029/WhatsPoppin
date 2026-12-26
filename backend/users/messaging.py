"""Sending account emails, using Django's email settings.

Local development prints emails to the server console unless EMAIL_HOST is set.
"""

import logging

from django.conf import settings
from django.core.mail import get_connection, send_mail

logger = logging.getLogger("whatspoppin.messaging")


class MessagingUnavailable(Exception):
    pass


def send_code_email(email, code):
    _send_code(
        email,
        "Your WhatsPoppin verification code",
        f"Your WhatsPoppin verification code is {code}. It expires in 10 minutes.\n\n"
        "If you didn't try to create an account, you can ignore this email.",
    )


def send_recovery_email(email, code):
    _send_code(
        email,
        "Your WhatsPoppin account recovery code",
        f"Your WhatsPoppin account recovery code is {code}. It expires in 10 minutes.\n\n"
        "Use it to choose a new password. Don't share it with anyone.\n\n"
        "If you didn't ask for this, you can ignore this email. Your password hasn't changed.",
    )


def send_email_change_code(email, code):
    _send_code(
        email,
        "Confirm your new WhatsPoppin email",
        f"Your WhatsPoppin code is {code}. It expires in 10 minutes.\n\n"
        "Enter it in the app to use this email address for your account. Don't share it with anyone.\n\n"
        "If you didn't ask for this, you can ignore this email.",
    )


def send_password_changed_email(email, signed_out="every device"):
    _send_notice(
        email,
        "Your WhatsPoppin password was changed",
        "Your WhatsPoppin password was just changed, and your account was signed out "
        f"on {signed_out}.\n\n"
        "If this wasn't you, open WhatsPoppin and use \"Forgot your password?\" on the "
        "sign-in page to choose a new one. Change your email password too, because "
        "someone may have access to your inbox.",
    )


def send_email_changed_email(old_email):
    _send_notice(
        old_email,
        "Your WhatsPoppin email was changed",
        "The email address on your WhatsPoppin account was just changed, so this address "
        "no longer works for signing in or recovering the account.\n\n"
        "If this wasn't you, contact whatspoppin902@gmail.com right away.",
    )


def send_account_deleted_email(email):
    _send_notice(
        email,
        "Your WhatsPoppin account was deleted",
        "Your WhatsPoppin account was just permanently deleted, along with your saved spots "
        "and crowd reports.\n\n"
        "If this wasn't you, contact whatspoppin902@gmail.com. We can't restore the account.",
    )


def _send_notice(email, subject, body):
    """Tell someone about a change that is already saved, so a failure is only logged."""
    try:
        send_mail(
            subject,
            body,
            settings.DEFAULT_FROM_EMAIL,
            [email],
            # The person is waiting on this request, so don't hang on a slow mail server.
            connection=get_connection(timeout=5),
        )
    except Exception as error:  # SMTP and connection errors vary by backend.
        logger.error("Account notice email failed: %s", error)


def _send_code(email, subject, body):
    try:
        send_mail(subject, body, settings.DEFAULT_FROM_EMAIL, [email])
    except Exception as error:  # SMTP and connection errors vary by backend.
        logger.error("Verification email failed: %s", error)
        raise MessagingUnavailable("We couldn't send an email right now. Try again shortly.")
