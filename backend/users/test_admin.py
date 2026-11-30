from datetime import date

from django.test import TestCase
from django.urls import reverse
from django.utils import timezone

from .models import User, VerificationCode


class VerificationCodeAdminTests(TestCase):
    def test_only_superuser_can_reset_selected_email_cooldown(self):
        user = User.objects.create_user(
            username="operator", email="operator@example.com",
            date_of_birth=date(2000, 1, 1), is_staff=True,
        )
        now = timezone.now()
        code = VerificationCode.objects.create(
            channel=VerificationCode.EMAIL, destination="signup@example.com",
            last_sent_at=now, locked_until=now, expires_at=now,
            resends=3, failed_attempts=2, code_hash="existing-hash",
        )
        url = reverse("admin:users_verificationcode_changelist")
        action = {"action": "reset_resend_cooldown", "_selected_action": [code.pk]}
        self.client.force_login(user)
        self.assertEqual(self.client.post(url, action).status_code, 403)

        user.is_superuser = True
        user.save(update_fields=["is_superuser"])
        self.assertEqual(self.client.post(url, action).status_code, 302)
        code.refresh_from_db()
        self.assertIsNone(code.locked_until)
        self.assertEqual(code.resends, 0)
        self.assertLess(code.last_sent_at, now)
        self.assertEqual(code.failed_attempts, 2)
        self.assertEqual(code.code_hash, "existing-hash")
