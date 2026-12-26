from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from threading import Barrier
from unittest import skipUnless
from unittest.mock import patch

from django.contrib.auth.hashers import make_password
from django.core import mail
from django.core.cache import cache
from django.db import close_old_connections, connection
from django.test import TestCase, TransactionTestCase
from django.urls import reverse
from django.utils import timezone
from rest_framework.authtoken.models import Token
from rest_framework.test import APIClient, APITestCase

from . import messaging
from .models import OldPassword, RecoverySession, SignupSession, User, VerificationCode
from .test_registration import Clock, email_code

EMAIL_URL = "/api/auth/recovery/email/"
PASSWORD_URL = "/api/auth/recovery/password/"
SIGN_IN_URL = "/api/auth/sign-in/"
OLD = "RiverCamping904"
NEW = "MountainBiking517"
USED = "You’ve used this password before. Choose a different one."


def create_user(username="alex", **extra):
    return User.objects.create_user(
        username=username, email=f"{username}@example.com", password=OLD,
        date_of_birth=date(2000, 1, 1), **extra,
    )


class RecoveryCase(APITestCase):
    def setUp(self):
        cache.clear()
        self.user = create_user()
        self.token = None

    def post(self, url, **data):
        return self.client.post(url, data, format="json")

    def start(self, email="alex@example.com"):
        response = self.post(EMAIL_URL, email=email, recovery_token=self.token)
        self.token = response.data.get("recovery_token", self.token)
        return response

    def resend(self):
        return self.post(EMAIL_URL + "resend/", recovery_token=self.token)

    def verify(self, code):
        return self.post(EMAIL_URL + "verify/", recovery_token=self.token, code=code)

    def reset(self, password=NEW, confirm=None):
        return self.post(
            PASSWORD_URL, recovery_token=self.token, password=password,
            confirm_password=password if confirm is None else confirm,
        )

    def confirm_email(self, user=None):
        """Skip to the new password page."""
        self.token = f"verified-{RecoverySession.objects.count()}"
        RecoverySession.objects.create(
            token=self.token, email=(user or self.user).email, email_verified=True,
        )

    def sign_in(self, password, login="alex"):
        return self.post(SIGN_IN_URL, login=login, password=password)

    def assert_password(self, password):
        self.user.refresh_from_db()
        self.assertTrue(self.user.check_password(password))


class RecoveryEmailTests(RecoveryCase):
    def test_registered_email_gets_a_recovery_code(self):
        response = self.start("Alex@Example.com")
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["email"], "alex@example.com")
        self.assertEqual(response.data["resends_left"], 3)
        self.assertEqual(mail.outbox[-1].to, ["alex@example.com"])
        self.assertIn("recovery code", mail.outbox[-1].subject)
        self.assertNotIn("create an account", mail.outbox[-1].body)

    def test_unregistered_email_is_reported_and_sends_nothing(self):
        response = self.start("nobody@example.com")
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.data["email"], ["No account exists with this email."])
        self.assertEqual(response.data["code"], "no_account")
        self.assertEqual(len(mail.outbox), 0)
        self.assertFalse(RecoverySession.objects.exists())

    def test_invalid_email_is_rejected(self):
        for bad in ["", "alex", "alex@example", "a b@example.com", None, ["alex@example.com"]]:
            with self.subTest(bad=bad):
                response = self.start(bad)
                self.assertEqual(response.status_code, 400)
                self.assertNotIn("code", response.data)

    def test_accounts_turned_off_by_an_admin_cannot_recover(self):
        for change in ({"is_active": False}, {"is_active": True, "password": make_password(None)}):
            with self.subTest(change=list(change)):
                User.objects.filter(pk=self.user.pk).update(**change)
                response = self.start()
                self.assertEqual(response.status_code, 400)
                self.assertIn("isn’t available", response.data["email"][0])
                self.confirm_email()
                self.assertEqual(self.reset().status_code, 400)
        self.assertEqual(len(mail.outbox), 0)

    def test_limits_match_sign_up(self):
        clock = Clock(self)
        self.start()
        self.assertEqual(self.resend().status_code, 429)
        for left in (2, 1, 0):
            clock.advance(seconds=60)
            response = self.resend()
            self.assertEqual(response.status_code, 200, response.data)
            self.assertEqual(response.data["resends_left"], left)
        clock.advance(minutes=29)
        self.assertEqual(self.resend().status_code, 429)
        clock.advance(minutes=1)
        self.assertEqual(self.resend().data["resends_left"], 3)

    def test_five_wrong_guesses_and_expiry(self):
        clock = Clock(self)
        self.start()
        real = email_code()
        wrong = "000000" if real != "000000" else "111111"
        for _ in range(5):
            self.assertEqual(self.verify(wrong).data["code"][0], "That code is incorrect.")
        self.assertIn("Too many incorrect codes", self.verify(real).data["code"][0])
        clock.advance(minutes=1)
        self.resend()
        clock.advance(minutes=11)
        self.assertIn("expired", self.verify(email_code()).data["code"][0])
        self.assertEqual(self.reset().status_code, 400)
        self.assert_password(OLD)

    def test_failed_email_does_not_use_up_a_send(self):
        with patch("users.messaging.send_recovery_email", side_effect=messaging.MessagingUnavailable("down")):
            self.assertEqual(self.start().status_code, 503)
        self.assertFalse(VerificationCode.objects.exists())

    def test_changing_the_email_needs_a_new_confirmation(self):
        create_user("sam")
        self.start()
        self.verify(email_code())
        self.start("sam@example.com")
        self.assertEqual(self.reset().data["non_field_errors"], ["Confirm your email first."])

    def test_sign_up_and_recovery_do_not_mix(self):
        # A sign-up code for the same address isn't accepted here, and neither is its session.
        self.start()
        recovery_code = email_code()
        with patch("users.verification.secrets.randbelow", return_value=(int(recovery_code) + 1) % 10**6):
            from . import verification
            verification.issue_code(VerificationCode.EMAIL, self.user.email, lambda code: setattr(self, "code", code))
        self.assertEqual(self.verify(self.code).status_code, 400)
        self.assertEqual(self.verify(recovery_code).status_code, 200)

        SignupSession.objects.create(token="signup", email=self.user.email, email_verified=True)
        self.token = "signup"
        self.assertTrue(self.reset().data["restart"])
        self.confirm_email()
        response = self.post("/api/auth/register/", signup_token=self.token)
        self.assertTrue(response.data["restart"])

    def test_every_step_needs_a_live_session(self):
        for response in (self.resend(), self.verify("123456"), self.reset()):
            self.assertTrue(response.data["restart"])
        self.confirm_email()
        RecoverySession.objects.update(created_at=timezone.now() - timedelta(hours=2))
        self.assertTrue(self.reset().data["restart"])
        self.assert_password(OLD)


class NewPasswordTests(RecoveryCase):
    def test_full_flow_changes_the_password(self):
        self.start()
        self.assertEqual(self.verify(email_code()).status_code, 200)
        response = self.reset()
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data, {"email": "alex@example.com"})
        self.assertEqual(self.sign_in(OLD).status_code, 400)
        self.assertEqual(self.sign_in(NEW).status_code, 200)
        self.user.refresh_from_db()
        self.assertNotIn(NEW, self.user.password)

    def test_needs_a_confirmed_email(self):
        self.start()
        self.assertEqual(self.reset().data["non_field_errors"], ["Confirm your email first."])
        self.assert_password(OLD)

    def test_signs_out_devices_ends_the_pause_and_sends_a_notice(self):
        sam = create_user("sam")
        old_token = Token.objects.create(user=self.user).key
        sam_token = Token.objects.create(user=sam).key
        for _ in range(11):
            paused = self.sign_in("WrongPassword1")
            self.sign_in("WrongPassword1", login="sam")
        self.assertEqual(paused.status_code, 429)

        self.confirm_email()
        self.assertEqual(self.reset().status_code, 200)
        self.assertEqual(mail.outbox[-1].subject, "Your WhatsPoppin password was changed")
        self.assertEqual(mail.outbox[-1].to, ["alex@example.com"])
        self.assertEqual(self.sign_in(NEW).status_code, 200)
        self.assertEqual(self.sign_in(OLD, login="sam").status_code, 429)  # Sam's pause stays.
        for key, status in ((old_token, 401), (sam_token, 200)):
            self.client.credentials(HTTP_AUTHORIZATION=f"Token {key}")
            self.assertEqual(self.client.get("/api/auth/role/").status_code, status)

    def test_failed_notice_still_changes_the_password(self):
        self.confirm_email()
        with patch("users.messaging.send_mail", side_effect=OSError("down")), self.assertLogs("whatspoppin.messaging"):
            self.assertEqual(self.reset().status_code, 200)
        self.assert_password(NEW)

    def test_a_reset_ends_every_recovery_for_the_account(self):
        self.confirm_email()
        first = self.token
        self.confirm_email()
        self.assertEqual(self.reset().status_code, 200)
        for token in (self.token, first):
            self.token = token
            self.assertTrue(self.reset("DesertClimbing286").data["restart"])
        self.assert_password(NEW)

    def test_same_password_rules_as_sign_up(self):
        self.confirm_email()
        token = Token.objects.create(user=self.user)
        cases = {
            "Short1": "at least 10", "lowercase123": "uppercase", "NoNumbersHere": "one number",
            "River Camping904": "spaces", "Password123": "too common", "Alex@example.com1": "too similar",
            "A1" * 65: "128",
        }
        for password, message in cases.items():
            with self.subTest(password=password[:20]):
                response = self.reset(password)
                self.assertEqual(response.status_code, 400)
                self.assertIn(message, " ".join(response.data["password"]))
        self.assertEqual(self.reset(NEW, "Different123").data["confirm_password"], ["Passwords do not match."])
        # Nothing changed, and the person can still try another password.
        self.assert_password(OLD)
        self.assertTrue(Token.objects.filter(pk=token.pk).exists())
        self.assertFalse(OldPassword.objects.exists())
        self.assertEqual(self.reset().status_code, 200)


class PasswordHistoryTests(RecoveryCase):
    def change(self, password):
        self.confirm_email()
        return self.reset(password)

    def test_current_and_every_earlier_password_are_rejected(self):
        third = "DesertClimbing286"
        self.assertEqual(self.change(OLD).data["password"], [USED])
        self.assertEqual(self.change(NEW).status_code, 200)
        self.assertEqual(self.change(third).status_code, 200)
        for used in (OLD, NEW, third):
            with self.subTest(used=used):
                self.assertEqual(self.change(used).data["password"], [USED])
        self.assert_password(third)
        self.assertEqual(OldPassword.objects.filter(user=self.user).count(), 2)

    def test_history_belongs_to_one_account(self):
        sam = create_user("sam")
        self.change(NEW)
        self.confirm_email(sam)
        self.assertEqual(self.reset(NEW).status_code, 200)

    def test_history_is_hashed_and_deleted_with_the_account(self):
        self.change(NEW)
        old = OldPassword.objects.get()
        self.assertNotIn(OLD, old.password_hash)
        self.user.delete()
        self.assertFalse(OldPassword.objects.exists())

    def test_only_password_changes_are_recorded(self):
        self.user = User.objects.get(pk=self.user.pk)
        self.user.first_name = "Alex"
        self.user.save()
        # Django saves a fresh hash of the same password when its settings change.
        self.user.password = make_password(OLD)
        self.user.save(update_fields=["password"])
        self.assertFalse(OldPassword.objects.exists())

    def test_history_and_password_are_saved_together(self):
        self.user.set_password(NEW)
        with patch("django.contrib.auth.base_user.AbstractBaseUser.save", side_effect=RuntimeError):
            with self.assertRaises(RuntimeError):
                self.user.save()
        self.assertFalse(OldPassword.objects.exists())
        self.assert_password(OLD)


class AdminPasswordTests(TestCase):
    def test_admin_changes_follow_the_history(self):
        admin = create_user("operator", is_staff=True, is_superuser=True)
        user = create_user()
        self.client.force_login(admin)
        url = reverse("admin:auth_user_password_change", args=[user.pk])

        def change(password):
            return self.client.post(url, {"password1": password, "password2": password, "usable_password": "true"})

        self.assertContains(change(OLD), "used this password before")
        self.assertEqual(change(NEW).status_code, 302)
        self.assertContains(change(OLD), "used this password before")
        user.refresh_from_db()
        self.assertTrue(user.check_password(NEW))

        # Turning the password off still remembers the one it replaced.
        user.set_unusable_password()
        user.save()
        self.assertEqual(user.old_passwords.count(), 2)

    def test_recovery_cooldowns_are_listed(self):
        self.client.force_login(create_user("operator", is_staff=True, is_superuser=True))
        now = timezone.now()
        VerificationCode.objects.create(
            channel=VerificationCode.RECOVERY, destination="alex@example.com", last_sent_at=now, expires_at=now,
        )
        self.assertContains(self.client.get(reverse("admin:users_verificationcode_changelist")), "Account recovery")


@skipUnless(connection.vendor == "postgresql", "Requires PostgreSQL")
class ConcurrentRecoveryTests(TransactionTestCase):
    def test_one_session_changes_the_password_once(self):
        cache.clear()
        user = create_user()
        RecoverySession.objects.create(token="verified", email=user.email, email_verified=True)
        barrier = Barrier(2)

        def reset(password):
            close_old_connections()
            try:
                barrier.wait(timeout=10)
                return APIClient().post(PASSWORD_URL, {
                    "recovery_token": "verified", "password": password, "confirm_password": password,
                }, format="json").status_code
            finally:
                close_old_connections()

        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(reset, [NEW, "DesertClimbing286"]))
        self.assertEqual(sorted(results), [200, 400])
        self.assertEqual(OldPassword.objects.count(), 1)
