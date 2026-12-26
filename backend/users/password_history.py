"""Password rule: an account can't go back to a password it has already used."""

from django.contrib.auth.hashers import check_password
from django.core.exceptions import ValidationError

from .models import OldPassword


class NotUsedBeforeValidator:
    """
    Listed in AUTH_PASSWORD_VALIDATORS, so it covers account recovery, password changes, and Django admin.

    User.save() records each old hash. Only exact matches can be found, because
    a hash can't be turned back into the password.
    """

    def validate(self, password, user=None):
        if user is None or user.pk is None:
            return
        old = OldPassword.objects.filter(user_id=user.pk).values_list("password_hash", flat=True)
        if any(check_password(password, used) for used in [user.password, *old]):
            raise ValidationError(
                "You’ve used this password before. Choose a different one.",
                code="password_used_before",
            )

    def get_help_text(self):
        return "Your password can’t be one you’ve used before."
