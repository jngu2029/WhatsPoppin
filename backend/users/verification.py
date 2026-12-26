"""Verification codes for sign-up, account recovery, and email changes: issuing, rate limiting, and checking them.

Limits for each email address, counted separately for each of those:
* a code is valid for CODE_LIFETIME and allows MAX_ATTEMPTS wrong guesses;
* a new code can be sent at most once per RESEND_COOLDOWN;
* after MAX_RESENDS resends, the next one waits LOCKOUT.
"""

import hashlib
import hmac
import re
import secrets
from datetime import timedelta

from django.conf import settings
from django.core.exceptions import ValidationError
from django.core.validators import validate_email
from django.db import transaction
from django.utils import timezone

from .models import VerificationCode

CODE_LIFETIME = timedelta(minutes=10)
RESEND_COOLDOWN = timedelta(minutes=1)
MAX_RESENDS = 3
LOCKOUT = timedelta(minutes=30)
MAX_ATTEMPTS = 5


class SendLimited(Exception):
    def __init__(self, available_at):
        super().__init__("Too many codes requested.")
        self.available_at = available_at


class CodeRejected(Exception):
    pass


def normalize_email(raw):
    """Return a lowercase email address, or raise ValidationError."""
    if not isinstance(raw, str) or re.search(r"\s", raw):
        raise ValidationError("Enter an email address without spaces.")
    value = raw.lower()
    validate_email(value)
    if len(value) > 254:  # The most the database holds.
        raise ValidationError("Enter a shorter email address.")
    return value


def _hash(channel, destination, code):
    message = f"{channel}:{destination}:{code}".encode()
    return hmac.new(settings.SECRET_KEY.encode(), message, hashlib.sha256).hexdigest()


def status(record):
    """What the app needs to show the resend button."""
    now = timezone.now()
    locked = record.locked_until is not None and record.locked_until > now
    available_at = record.locked_until if locked else record.last_sent_at + RESEND_COOLDOWN
    resends_left = 0 if locked else MAX_RESENDS - record.resends
    return {"resend_available_at": available_at.isoformat(), "resends_left": resends_left}


def pending_code(channel, destination):
    """The record for a code that was sent and can still be used, if any."""
    record = VerificationCode.objects.filter(channel=channel, destination=destination).first()
    if record and record.code_hash and record.expires_at > timezone.now():
        return record
    return None


def issue_code(channel, destination, deliver):
    """
    Create a new code and pass it to deliver(code), enforcing the send limits.

    If delivery fails, everything rolls back, so a failed email doesn't use up
    one of the person's resends.
    """
    now = timezone.now()
    with transaction.atomic():
        record = (
            VerificationCode.objects.select_for_update()
            .filter(channel=channel, destination=destination)
            .first()
        )
        if record is None:
            record = VerificationCode(channel=channel, destination=destination, resends=0)
        else:
            if record.locked_until and record.locked_until > now:
                raise SendLimited(record.locked_until)
            if record.locked_until:  # The 30 minute wait is over: start fresh.
                record.locked_until = None
                record.resends = 0
            elif now < record.last_sent_at + RESEND_COOLDOWN:
                raise SendLimited(record.last_sent_at + RESEND_COOLDOWN)
            # A send soon after the last one is a resend. After a long gap the count starts over.
            elif now - record.last_sent_at < LOCKOUT:
                record.resends += 1
            else:
                record.resends = 0

        code = f"{secrets.randbelow(10**6):06d}"
        record.code_hash = _hash(channel, destination, code)
        record.failed_attempts = 0
        record.expires_at = now + CODE_LIFETIME
        record.last_sent_at = now
        if record.resends >= MAX_RESENDS:
            record.locked_until = now + LOCKOUT
        record.save()
        deliver(code)
    return record


def check_code(channel, destination, code):
    """Raise CodeRejected unless code is the current code for destination. Each code works once."""
    code = re.sub(r"\s", "", code) if isinstance(code, str) else ""
    # Decide inside the transaction but raise after it commits. Raising inside
    # would roll back the failed-attempt count and remove the guess limit.
    problem = None
    with transaction.atomic():
        record = (
            VerificationCode.objects.select_for_update()
            .filter(channel=channel, destination=destination)
            .first()
        )
        if record is None or not record.code_hash or record.expires_at <= timezone.now():
            problem = "This code has expired. Request a new one."
        elif record.failed_attempts >= MAX_ATTEMPTS:
            problem = "Too many incorrect codes. Request a new one."
        elif re.fullmatch(r"[0-9]{6}", code) and hmac.compare_digest(
            _hash(channel, destination, code), record.code_hash
        ):
            record.code_hash = ""
            record.save(update_fields=["code_hash"])
        else:
            record.failed_attempts += 1
            record.save(update_fields=["failed_attempts"])
            problem = "That code is incorrect."
    if problem:
        raise CodeRejected(problem)
