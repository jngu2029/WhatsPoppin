from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal
from threading import Barrier
from unittest import skipUnless
from unittest.mock import patch

from django.contrib.auth.hashers import make_password
from django.core import mail
from django.core.cache import cache
from django.db import IntegrityError, close_old_connections, connection
from django.test import TransactionTestCase
from django.utils import timezone
from rest_framework.authtoken.models import Token
from rest_framework.test import APIClient, APITestCase

from favorites.models import Favorite
from reports.models import CrowdLevel, CrowdReport, WaitTime
from venues.models import Venue

from . import verification
from .models import (
    EmailChangeSession, FailedSignIn, OldPassword, RecoverySession, SignupSession, User, VerificationCode,
)
from .test_recovery import NEW, OLD, USED, create_user
from .test_registration import Clock, email_code

URL = "/api/auth/account/"
SIGN_IN_URL = "/api/auth/sign-in/"
NEW_EMAIL = "new.alex@example.com"
WRONG = ["Incorrect password."]


class AccountCase(APITestCase):
    def setUp(self):
        cache.clear()
        self.user = create_user()
        self.sign_in_as(self.user)
        self.change_token = None

    def sign_in_as(self, user):
        self.key = Token.objects.get_or_create(user=user)[0].key
        self.client.credentials(HTTP_AUTHORIZATION=f"Token {self.key}")

    def post(self, path, **data):
        return self.client.post(URL + path, data, format="json")

    def change_username(self, username="alexandra", password=OLD):
        return self.post("username/", username=username, current_password=password)

    def change_password(self, password=NEW, confirm=None, current=OLD):
        return self.post(
            "password/", current_password=current, password=password,
            confirm_password=password if confirm is None else confirm,
        )

    def start_email(self, email=NEW_EMAIL, current="alex@example.com", password=OLD):
        response = self.post(
            "email/", current_email=current, email=email, current_password=password,
            email_change_token=self.change_token,
        )
        self.change_token = response.data.get("email_change_token", self.change_token)
        return response

    def resend(self):
        return self.post("email/resend/", email_change_token=self.change_token)

    def verify(self, code):
        return self.post("email/verify/", email_change_token=self.change_token, code=code)

    def delete(self, password=OLD):
        return self.post("delete/", current_password=password)

    def sign_in(self, password=OLD, login="alex"):
        return APIClient().post(SIGN_IN_URL, {"login": login, "password": password}, format="json")

    def signed_in_status(self, key):
        client = APIClient()
        client.credentials(HTTP_AUTHORIZATION=f"Token {key}")
        return client.get(URL).status_code

    def assert_unchanged(self):
        user = User.objects.get(pk=self.user.pk)
        self.assertEqual((user.username, user.email), ("alex", "alex@example.com"))
        self.assertTrue(user.check_password(OLD))


class PasswordCheckTests(AccountCase):
    def test_signed_out_requests_are_rejected(self):
        self.client.credentials()
        for path in ("username/", "password/", "email/", "email/resend/", "email/verify/", "delete/"):
            with self.subTest(path=path):
                self.assertEqual(self.post(path).status_code, 401)

    def test_wrong_password_changes_nothing(self):
        for change in (
            lambda: self.change_username(password="Wrong"),
            lambda: self.change_password(current="Wrong"),
            lambda: self.start_email(password="Wrong"),
            lambda: self.delete("Wrong"),
        ):
            response = change()
            self.assertEqual(response.status_code, 400)
            self.assertEqual(response.data, {"current_password": WRONG})
        self.assert_unchanged()
        self.assertEqual(FailedSignIn.objects.count(), 4)
        self.assertEqual(len(mail.outbox), 0)

    def test_unusable_password_values_are_rejected_without_an_attempt(self):
        for bad in (None, "", 12345, True, ["x"], {"a": 1}, "x" * 129):
            for path in ("username/", "password/", "email/", "delete/"):
                with self.subTest(bad=str(bad)[:10], path=path):
                    cache.clear()
                    response = self.post(path, username="newname", current_password=bad)
                    self.assertEqual(response.status_code, 400)
                    self.assertIn("current_password", response.data)
        self.assertEqual(self.client.post(URL + "delete/", [1], format="json").status_code, 400)
        self.assertFalse(FailedSignIn.objects.exists())
        self.assert_unchanged()

    def test_password_is_not_trimmed(self):
        self.assertEqual(self.change_username(password=f" {OLD} ").data["current_password"], WRONG)

    def test_wrong_passwords_share_the_sign_in_limit(self):
        for _ in range(5):
            self.sign_in("Wrong")
            self.delete("Wrong")
        # The right password doesn't help while the account is paused, on either side.
        self.assertEqual(self.sign_in().status_code, 429)
        response = self.change_username()
        self.assertEqual(response.status_code, 429)
        self.assertIn("Too many wrong passwords", response.data["detail"])
        self.assertEqual(self.delete().status_code, 429)
        self.assert_unchanged()

    def test_right_password_is_not_counted(self):
        for number in range(12):
            self.assertEqual(self.change_username(f"alex{number}").status_code, 200)
        self.assertFalse(FailedSignIn.objects.exists())

    def test_password_changed_after_the_check_stops_the_change(self):
        # Stands in for another device changing the password at the same moment.
        def changed_meanwhile(*args, **kwargs):
            User.objects.filter(pk=self.user.pk).update(password=make_password("OtherDevice123"))

        for change in (self.change_password, self.delete, self.start_email):
            with self.subTest(change=change.__name__):
                User.objects.filter(pk=self.user.pk).update(password=make_password(OLD))
                with patch("users.account_views.require_password", side_effect=changed_meanwhile):
                    self.assertEqual(change().data["current_password"], WRONG)
        self.assertTrue(User.objects.get(pk=self.user.pk).check_password("OtherDevice123"))


class UsernameTests(AccountCase):
    def test_changes_the_username(self):
        response = self.change_username()
        self.assertEqual((response.status_code, response.data), (200, {"username": "alexandra"}))
        self.assertEqual(self.signed_in_status(self.key), 200)
        self.assertEqual(self.sign_in(login="alexandra").status_code, 200)
        self.assertEqual(self.sign_in().status_code, 400)

    def test_capitals_can_change_but_the_same_name_is_rejected(self):
        self.assertEqual(self.change_username("Alex").data, {"username": "Alex"})
        self.assertEqual(self.change_username("Alex").data["username"], ["That’s already your username."])

    def test_invalid_and_taken_names_are_rejected(self):
        create_user("sam")
        for bad in ("", "a b", " alexa", "a-b", "alex!", "x" * 151, None, 123, "SAM"):
            with self.subTest(bad=str(bad)[:10]):
                response = self.change_username(bad)
                self.assertEqual(response.status_code, 400)
                self.assertEqual(set(response.data), {"username"})
        self.assert_unchanged()

    def test_name_taken_after_the_check(self):
        with patch.object(User, "save", side_effect=IntegrityError):
            response = self.change_username()
        self.assertEqual(response.data["username"], ["This username is unavailable."])


class PasswordTests(AccountCase):
    def test_changes_the_password_and_replaces_the_token(self):
        self.sign_in("Wrong")
        response = self.change_password()
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(self.signed_in_status(self.key), 401)
        self.assertEqual(self.signed_in_status(response.data["token"]), 200)
        self.assertEqual(self.sign_in(OLD).status_code, 400)
        self.assertEqual(self.sign_in(NEW).status_code, 200)
        self.assertEqual(OldPassword.objects.filter(user=self.user).count(), 1)
        self.assertEqual(mail.outbox[-1].to, ["alex@example.com"])
        self.assertIn("your other devices", mail.outbox[-1].body)
        self.assertNotIn("every device", mail.outbox[-1].body)

    def test_ends_the_wrong_password_count(self):
        for _ in range(9):
            self.sign_in("Wrong")
        self.assertEqual(self.change_password().status_code, 200)
        self.assertFalse(FailedSignIn.objects.exists())

    def test_weak_mismatched_and_used_passwords_are_rejected(self):
        for password, message in {
            "Short1": "at least 10", "lowercase123": "uppercase", "NoNumbersHere": "one number",
            "River Camping904": "spaces", "Password123": "too common", OLD: USED,
        }.items():
            with self.subTest(password=password):
                self.assertIn(message, " ".join(self.change_password(password).data["password"]))
        self.assertEqual(
            self.change_password(NEW, "Different123").data, {"confirm_password": ["Passwords do not match."]},
        )
        self.assert_unchanged()
        self.assertEqual(self.signed_in_status(self.key), 200)
        self.assertEqual(len(mail.outbox), 0)

    def test_cancels_recovery_and_a_pending_email_change(self):
        self.start_email()
        code = email_code()
        RecoverySession.objects.create(token="recovery", email=self.user.email, email_verified=True)
        self.client.credentials(HTTP_AUTHORIZATION=f"Token {self.change_password().data['token']}")
        self.assertFalse(RecoverySession.objects.exists())
        self.assertTrue(self.verify(code).data["restart"])
        self.assertEqual(User.objects.get().email, "alex@example.com")

    def test_recovery_cancels_a_pending_email_change(self):
        self.start_email()
        code = email_code()
        RecoverySession.objects.create(token="recovery", email=self.user.email, email_verified=True)
        response = self.client.post("/api/auth/recovery/password/", {
            "recovery_token": "recovery", "password": NEW, "confirm_password": NEW,
        }, format="json", HTTP_AUTHORIZATION="")
        self.assertEqual(response.status_code, 200, response.data)
        self.assertIn("every device", mail.outbox[-1].body)
        self.sign_in_as(self.user)
        self.assertTrue(self.verify(code).data["restart"])
        self.assertEqual(User.objects.get().email, "alex@example.com")


class EmailTests(AccountCase):
    def test_changes_the_email_once_confirmed(self):
        RecoverySession.objects.create(token="recovery", email=self.user.email, email_verified=True)
        response = self.start_email("New.Alex@Example.com", current="ALEX@example.com")
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(set(response.data), {"email_change_token", "email", "resend_available_at", "resends_left"})
        self.assertEqual((response.data["email"], response.data["resends_left"]), (NEW_EMAIL, 3))
        self.assertEqual(mail.outbox[-1].to, [NEW_EMAIL])
        self.assert_unchanged()

        response = self.verify(email_code())
        self.assertEqual((response.status_code, response.data), (200, {"email": "new•••••@example.com"}))
        self.assertEqual(User.objects.get().email, NEW_EMAIL)
        self.assertFalse(EmailChangeSession.objects.exists())
        self.assertFalse(RecoverySession.objects.exists())
        # The old address is told, and this device stays signed in.
        self.assertEqual(mail.outbox[-1].to, ["alex@example.com"])
        self.assertIn("whatspoppin902@gmail.com", mail.outbox[-1].body)
        self.assertEqual(self.signed_in_status(self.key), 200)
        self.assertEqual(self.sign_in(login=NEW_EMAIL).status_code, 200)

    def test_wrong_current_email_sends_nothing_and_counts(self):
        for _ in range(10):
            response = self.start_email(current="other@example.com")
            self.assertEqual(set(response.data), {"current_email"})
        self.assertEqual(self.start_email().status_code, 429)
        self.assertEqual(self.sign_in().status_code, 429)
        self.assertEqual(len(mail.outbox), 0)
        self.assertFalse(EmailChangeSession.objects.exists())

    def test_wrong_password_hides_whether_the_current_email_is_right(self):
        for current in ("alex@example.com", "other@example.com"):
            self.assertEqual(
                self.start_email(current=current, password="Wrong").data, {"current_password": WRONG},
            )

    def test_unusable_new_emails_are_rejected(self):
        create_user("sam")
        for bad in ("Alex@Example.com", "SAM@example.com", "nope", "a b@example.com", None, 5, f"a@{'b.' * 140}com"):
            with self.subTest(bad=str(bad)[:20]):
                self.assertEqual(set(self.start_email(bad).data), {"email"})
        self.assertEqual(len(mail.outbox), 0)
        self.assertFalse(EmailChangeSession.objects.exists())

    def test_wrong_expired_and_used_codes(self):
        clock = Clock(self)
        self.start_email()
        real = email_code()
        wrong = "000000" if real != "000000" else "111111"
        for _ in range(5):
            self.assertEqual(self.verify(wrong).data["code"], ["That code is incorrect."])
        self.assertIn("Too many incorrect codes", self.verify(real).data["code"][0])
        clock.advance(minutes=1)
        self.resend()
        clock.advance(minutes=11)
        self.assertIn("expired", self.verify(email_code()).data["code"][0])
        self.assert_unchanged()
        self.resend()
        code = email_code()
        self.assertEqual(self.verify(code).status_code, 200)
        self.assertTrue(self.verify(code).data["restart"])

    def test_resend_limits_and_expired_session(self):
        clock = Clock(self)
        self.start_email()
        self.assertEqual(self.resend().status_code, 429)
        for left in (2, 1, 0):
            clock.advance(seconds=60)
            response = self.resend()
            self.assertEqual((response.status_code, response.data["resends_left"]), (200, left))
            self.assertEqual(response.data["email"], NEW_EMAIL)
        clock.advance(minutes=29)
        blocked = self.resend()
        self.assertEqual(blocked.status_code, 429)
        self.assertIn("resend_available_at", blocked.data)
        clock.advance(minutes=60)
        self.assertTrue(self.resend().data["restart"])

    def test_session_belongs_to_one_account(self):
        self.start_email()
        self.sign_in_as(create_user("sam"))
        self.assertTrue(self.verify(email_code()).data["restart"])
        self.assertTrue(self.resend().data["restart"])
        self.assert_unchanged()

    def test_only_the_latest_change_is_pending(self):
        self.start_email()
        first, code = self.change_token, email_code()
        self.change_token = None
        self.start_email("second@example.com")
        self.assertEqual(EmailChangeSession.objects.count(), 1)
        self.change_token = first
        self.assertTrue(self.verify(code).data["restart"])

    def test_changing_the_new_address_needs_its_own_code(self):
        self.start_email()
        code = email_code()
        self.start_email("second@example.com")
        if email_code() != code:
            self.assertEqual(self.verify(code).status_code, 400)
        self.assert_unchanged()

    def test_email_taken_before_confirming(self):
        for race in (False, True):
            with self.subTest(race=race):
                self.start_email()
                code = email_code()
                if race:  # Taken between the check and the save.
                    with patch.object(User, "save", side_effect=IntegrityError):
                        response = self.verify(code)
                else:
                    sam = create_user("sam")
                    User.objects.filter(pk=sam.pk).update(email=NEW_EMAIL)
                    response = self.verify(code)
                    sam.delete()
                    VerificationCode.objects.all().delete()
                self.assertEqual(response.status_code, 400)
                self.assertTrue(response.data["restart"])
                self.assertIn("already linked", response.data["non_field_errors"][0])
                self.assert_unchanged()
                self.assertFalse(EmailChangeSession.objects.exists())

    def test_codes_and_sessions_do_not_work_for_another_flow(self):
        self.start_email()
        codes = {}
        numbers = {VerificationCode.EMAIL: 111111, VerificationCode.RECOVERY: 222222, VerificationCode.CHANGE: 333333}
        VerificationCode.objects.all().delete()
        for channel, number in numbers.items():
            with patch("users.verification.secrets.randbelow", return_value=number):
                verification.issue_code(channel, NEW_EMAIL, lambda code: codes.update({channel: code}))
        SignupSession.objects.create(token="signup", email=NEW_EMAIL)
        RecoverySession.objects.create(token="recovery", email=NEW_EMAIL)

        for channel in (VerificationCode.EMAIL, VerificationCode.RECOVERY):
            self.assertEqual(self.verify(codes[channel]).data["code"], ["That code is incorrect."])
        change = codes[VerificationCode.CHANGE]
        for flow in ("signup", "recovery"):
            url = f"/api/auth/{flow}/email/verify/"
            response = self.client.post(url, {f"{flow}_token": flow, "code": change}, format="json")
            self.assertEqual(response.data["code"], ["That code is incorrect."])
            response = self.client.post(url, {f"{flow}_token": self.change_token, "code": change}, format="json")
            self.assertTrue(response.data["restart"])
        self.assertEqual(self.verify(change).status_code, 200)

    def test_failed_code_email_reports_503(self):
        with patch("users.messaging.send_mail", side_effect=OSError("down")), self.assertLogs("whatspoppin.messaging"):
            self.assertEqual(self.start_email().status_code, 503)
        self.assertFalse(VerificationCode.objects.exists())


class DeleteTests(AccountCase):
    def setUp(self):
        super().setUp()
        self.sam = create_user("sam")
        self.venue = Venue.objects.create(
            name="Hall", address="1 Main St", city="College Park", state="MD",
            latitude=Decimal("38.98"), longitude=Decimal("-76.93"),
        )
        for user in (self.user, self.sam):
            CrowdReport.objects.create(
                user=user, venue=self.venue, crowd_level=CrowdLevel.EMPTY, wait_time=WaitTime.values[0],
            )
            Favorite.objects.create(user=user, venue=self.venue)

    def test_deletes_only_this_persons_data(self):
        self.start_email()
        self.sign_in("Wrong")
        now = timezone.now()
        for user in (self.user, self.sam):
            SignupSession.objects.create(token=f"signup-{user.pk}", email=user.email)
            RecoverySession.objects.create(token=f"recovery-{user.pk}", email=user.email)
            VerificationCode.objects.create(
                channel=VerificationCode.RECOVERY, destination=user.email, last_sent_at=now, expires_at=now,
            )
            OldPassword.objects.create(user=user, password_hash="hash")

        response = self.delete()
        self.assertEqual(response.status_code, 204)
        self.assertEqual(self.signed_in_status(self.key), 401)
        self.assertEqual(User.objects.get(), self.sam)
        for model in (CrowdReport, Favorite, OldPassword):
            self.assertEqual(model.objects.get().user, self.sam, model)
        for model in (SignupSession, RecoverySession):
            self.assertEqual(model.objects.get().email, self.sam.email, model)
        self.assertEqual(VerificationCode.objects.get().destination, self.sam.email)
        self.assertFalse(EmailChangeSession.objects.exists())
        self.assertFalse(FailedSignIn.objects.exists())
        self.assertTrue(Venue.objects.filter(pk=self.venue.pk).exists())
        self.assertEqual(mail.outbox[-1].to, ["alex@example.com"])
        self.assertIn("deleted", mail.outbox[-1].subject)
        # The username and email are free again.
        create_user()

    def test_staff_and_admins_are_refused(self):
        for flags in ({"is_staff": True}, {"is_staff": False, "is_superuser": True}):
            with self.subTest(flags=flags):
                User.objects.filter(pk=self.user.pk).update(**flags)
                response = self.delete()
                self.assertEqual(response.status_code, 403)
                self.assertIn("can’t be deleted", response.data["detail"])
        self.assert_unchanged()

    def test_someone_made_staff_after_the_check_is_refused(self):
        def promoted(*args, **kwargs):
            User.objects.filter(pk=self.user.pk).update(is_staff=True)

        with patch("users.account_views.require_password", side_effect=promoted):
            self.assertEqual(self.delete().status_code, 403)
        self.assert_unchanged()


class FailedNoticeTests(AccountCase):
    def test_a_failed_notice_does_not_undo_the_change(self):
        self.start_email()
        code = email_code()
        with patch("users.messaging.send_mail", side_effect=OSError("down")), self.assertLogs("whatspoppin.messaging") as logs:
            self.assertEqual(self.verify(code).status_code, 200)
            response = self.change_password()
            self.assertEqual(response.status_code, 200)
            self.client.credentials(HTTP_AUTHORIZATION=f"Token {response.data['token']}")
            self.assertEqual(User.objects.get().email, NEW_EMAIL)
            self.assertEqual(self.delete(NEW).status_code, 204)
        self.assertEqual(len(logs.output), 3)
        self.assertFalse(User.objects.exists())


@skipUnless(connection.vendor == "postgresql", "Requires PostgreSQL")
class ConcurrentAccountTests(TransactionTestCase):
    def run_together(self, *calls):
        """Send each (user, path, data) at the same moment and return the status codes."""
        cache.clear()
        keys = [Token.objects.get_or_create(user=user)[0].key for user, _, _ in calls]
        barrier = Barrier(len(calls))

        def send(call, key):
            close_old_connections()
            try:
                client = APIClient()
                client.credentials(HTTP_AUTHORIZATION=f"Token {key}")
                barrier.wait(timeout=10)
                return client.post(URL + call[1], call[2], format="json").status_code
            finally:
                close_old_connections()

        with ThreadPoolExecutor(max_workers=len(calls)) as pool:
            return sorted(pool.map(send, calls, keys))

    def test_two_people_taking_one_username(self):
        data = {"username": "wanted", "current_password": OLD}
        self.assertEqual(
            self.run_together((create_user(), "username/", data), (create_user("sam"), "username/", data)),
            [200, 400],
        )

    def test_two_password_changes_at_once(self):
        user = create_user()
        calls = [
            (user, "password/", {"current_password": OLD, "password": new, "confirm_password": new})
            for new in (NEW, "DesertClimbing286")
        ]
        results = self.run_together(*calls)
        self.assertEqual(results[0], 200)
        # The loser is refused, or finds its token already replaced.
        self.assertIn(results[1], (400, 401))
        self.assertEqual(OldPassword.objects.count(), 1)
