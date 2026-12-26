"""Pause sign-in to one account after too many wrong passwords."""

import math
from datetime import timedelta

from django.utils import timezone
from django.utils.crypto import salted_hmac
from rest_framework.exceptions import Throttled

from .models import FailedSignIn

MAX_FAILURES = 10
WINDOW = timedelta(minutes=15)


def _key(subject):
    return salted_hmac("users.sign_in_limit", subject, algorithm="sha256").hexdigest()


def clear_failures(account):
    """End any pause on this account, after its password is reset."""
    FailedSignIn.objects.filter(key=_key(f"user:{account.pk}")).delete()


def start_attempt(account, login):
    """
    Record a sign-in attempt before the password is checked, or raise Throttled.

    Delete the returned record if the password is right. Recording first means
    requests sent at the same moment can't all get in under the limit.
    """
    # Username and email share one count. An unknown login is counted the same
    # way, so the pause doesn't reveal which accounts exist.
    key = _key(f"user:{account.pk}" if account else f"login:{login.lower()}")
    now = timezone.now()
    FailedSignIn.objects.filter(created_at__lte=now - WINDOW).delete()
    attempt = FailedSignIn.objects.create(key=key)
    recent = FailedSignIn.objects.filter(key=key)
    if recent.count() > MAX_FAILURES:
        attempt.delete()
        oldest = recent.order_by("created_at").values_list("created_at", flat=True).first()
        seconds = math.ceil(((oldest or now) + WINDOW - now).total_seconds())
        minutes = max(1, math.ceil(seconds / 60))
        error = Throttled(detail=(
            "Too many wrong passwords. Try again in "
            f"{minutes} {'minute' if minutes == 1 else 'minutes'}."
        ))
        error.wait = seconds
        raise error
    return attempt
