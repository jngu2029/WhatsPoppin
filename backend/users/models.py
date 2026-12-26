from django.contrib.auth.hashers import is_password_usable
from django.contrib.auth.models import AbstractUser, UserManager as DjangoUserManager
from django.core.exceptions import ValidationError
from django.db import models, transaction
from django.db.models.functions import Lower
from django.utils import timezone


class UserManager(DjangoUserManager):
    """Create users with Django's password hashing and a required email."""

    def _create_user_object(self, username, email, password, **extra_fields):
        if not email:
            raise ValueError("Users must have an email address.")
        email = self.normalize_email(email).lower()
        return super()._create_user_object(username, email, password, **extra_fields)


class User(AbstractUser):
    """
    Account for someone using WhatsPoppin.

    Password storage comes from Django's authentication framework.
    Call User.objects.create_user() or the admin so the password is hashed.
    created_at is the application timestamp. Django also stores date_joined.
    """

    email = models.EmailField("email address", unique=True)
    date_of_birth = models.DateField(blank=False, null=False)
    created_at = models.DateTimeField(auto_now_add=True)

    objects = UserManager()

    class Meta:
        ordering = ["username"]
        constraints = [
            models.UniqueConstraint(Lower("username"), name="user_username_ci_unique"),
            models.UniqueConstraint(Lower("email"), name="user_email_ci_unique"),
            models.CheckConstraint(
                condition=~models.Q(email=""),
                name="user_email_not_blank",
            ),
        ]

    def clean(self):
        super().clean()
        if self.date_of_birth and self.date_of_birth > timezone.localdate():
            raise ValidationError(
                {"date_of_birth": "Date of birth cannot be in the future."}
            )

    def save(self, *args, **kwargs):
        if self.email:
            self.email = self.__class__.objects.normalize_email(self.email).lower()
        with transaction.atomic():
            self._remember_old_password(kwargs.get("update_fields"))
            super().save(*args, **kwargs)

    def _remember_old_password(self, update_fields):
        """Keep the hash this save is about to replace, so it can't be reused later."""
        # Django also saves a new hash of the same password now and then. That
        # leaves _password empty and isn't a password change.
        changed = self._password is not None or not self.has_usable_password()
        saved = update_fields is None or "password" in update_fields
        if self._state.adding or not changed or not saved:
            return
        old = User.objects.filter(pk=self.pk).values_list("password", flat=True).first()
        if old and old != self.password and is_password_usable(old):
            OldPassword.objects.create(user=self, password_hash=old)

    @property
    def role_label(self):
        if self.is_superuser:
            return "Admin"
        if self.is_staff:
            return "Staff"
        return None

    def __str__(self):
        return f"{self.username} ({self.email})"


class OldPassword(models.Model):
    """The hash of a password an account used before. See password_history.py."""

    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="old_passwords")
    password_hash = models.CharField(max_length=128)
    replaced_at = models.DateTimeField(auto_now_add=True)


class FailedSignIn(models.Model):
    """One wrong password, kept only while it counts toward the sign-in limit."""

    # A keyed hash of the account or of what was typed, never the text itself.
    key = models.CharField(max_length=64, db_index=True)
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)


class EmailSession(models.Model):
    """
    One person's progress through steps that start by confirming an email.

    The app holds the random token and sends it with each step. The last step
    only works once the email on this session has been confirmed with a code.
    """

    LIFETIME = timezone.timedelta(hours=1)

    token = models.CharField(max_length=64, unique=True)
    email = models.EmailField(blank=True)
    email_verified = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        abstract = True

    def is_expired(self):
        return timezone.now() - self.created_at > self.LIFETIME


class SignupSession(EmailSession):
    """Progress through sign-up."""

    def __str__(self):
        return f"Sign-up for {self.email or 'no email yet'}"


class RecoverySession(EmailSession):
    """Progress through account recovery. Separate, so neither token works for the other."""

    def __str__(self):
        return f"Recovery for {self.email or 'no email yet'}"


class EmailChangeSession(EmailSession):
    """A signed-in person's pending email change. `email` is the new address."""

    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="email_changes")

    def __str__(self):
        return f"Email change to {self.email or 'no email yet'}"


class VerificationCode(models.Model):
    """
    The current code for one email address, plus its send limits.

    There is one row per email and channel (what the code is for), so the resend
    limits apply to the email itself, not to a session that could be restarted.
    """

    EMAIL = "email"
    RECOVERY = "reset"
    CHANGE = "new"
    CHANNELS = [(EMAIL, "Sign-up"), (RECOVERY, "Account recovery"), (CHANGE, "Email change")]

    channel = models.CharField(max_length=5, choices=CHANNELS)
    destination = models.CharField(max_length=254)
    code_hash = models.CharField(max_length=64, blank=True)
    expires_at = models.DateTimeField()
    failed_attempts = models.PositiveSmallIntegerField(default=0)
    last_sent_at = models.DateTimeField()
    resends = models.PositiveSmallIntegerField(default=0)
    locked_until = models.DateTimeField(null=True, blank=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["channel", "destination"], name="one_code_per_destination"),
        ]

    def __str__(self):
        return f"{self.channel} code for {self.destination}"
