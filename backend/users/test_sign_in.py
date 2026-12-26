from datetime import date, timedelta
from unittest.mock import patch

from django.conf import settings
from django.core.cache import cache
from django.test import override_settings
from rest_framework.test import APITestCase
from rest_framework.throttling import ScopedRateThrottle

from .models import FailedSignIn, User

URL = "/api/auth/sign-in/"
PASSWORD = "RiverCamping904"


class SignInTests(APITestCase):
    def setUp(self):
        cache.clear()
        self.alex = User.objects.create_user(
            username="alex", email="alex@example.com", password=PASSWORD,
            date_of_birth=date(2000, 1, 1),
        )
        self.sam = User.objects.create_user(
            username="sam", email="sam@example.com", password="OtherPassword123",
            date_of_birth=date(2000, 1, 1),
        )

    def sign_in(self, login, password=PASSWORD, field="login"):
        return self.client.post(URL, {field: login, "password": password}, format="json")

    def test_username_signs_in(self):
        response = self.sign_in("alex")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["username"], "alex")
        self.assertTrue(response.data["token"])

    def test_account_details_require_authentication_and_censor_the_email(self):
        url = "/api/auth/account/"
        self.assertEqual(self.client.get(url).status_code, 401)
        token = self.sign_in("alex").data["token"]
        self.client.credentials(HTTP_AUTHORIZATION=f"Token {token}")
        for email, expected in [
            ("alex@example.com", "ale•••••@example.com"),
            ("alexandra.smith@mail.example.com", "ale•••••@mail.example.com"),
            ("sam@other.com", "s•••••@other.com"),
            ("a@other.com", "a•••••@other.com"),
        ]:
            with self.subTest(email=email):
                User.objects.filter(pk=self.alex.pk).update(email=email)
                response = self.client.get(url)
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.data, {"username": "alex", "email": expected})

    def test_account_role_requires_authentication_and_prioritizes_superuser(self):
        url = "/api/auth/role/"
        self.assertEqual(self.client.get(url).status_code, 401)
        token = self.sign_in("alex").data["token"]
        self.client.credentials(HTTP_AUTHORIZATION=f"Token {token}")
        for staff, superuser, expected in [
            (False, False, None), (True, False, "Staff"), (True, True, "Admin"),
        ]:
            with self.subTest(role=expected):
                User.objects.filter(pk=self.alex.pk).update(
                    is_staff=staff, is_superuser=superuser
                )
                self.assertEqual(self.client.get(url).data, {"role": expected})

    def test_email_signs_in_to_its_own_account(self):
        response = self.sign_in("alex@example.com")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["username"], "alex")

    def test_username_and_email_are_case_insensitive_and_trimmed(self):
        self.assertEqual(self.sign_in("  ALEX ").status_code, 200)
        self.assertEqual(self.sign_in(" Alex@Example.COM ").status_code, 200)

    def test_older_clients_sending_username_still_work(self):
        self.assertEqual(self.sign_in("alex@example.com", field="username").status_code, 200)

    def test_email_only_works_with_the_password_of_the_account_it_is_linked_to(self):
        # Sam's email with Alex's password must not sign in to either account.
        response = self.sign_in("sam@example.com", PASSWORD)
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.data["non_field_errors"][0], "Incorrect username, email, or password.")

    def test_invalid_email_is_rejected_before_any_lookup(self):
        for bad in ["alex@", "@example.com", "alex@example", "alex@@example.com", "a b@example.com"]:
            response = self.sign_in(bad)
            self.assertEqual(response.status_code, 400, bad)
            self.assertEqual(response.data["login"][0], "Enter a valid email address.", bad)

    def test_unknown_accounts_and_wrong_passwords_get_the_same_message(self):
        messages = {
            self.sign_in("nobody").data["non_field_errors"][0],
            self.sign_in("nobody@example.com").data["non_field_errors"][0],
            self.sign_in("alex", "WrongPassword1").data["non_field_errors"][0],
            self.sign_in("alex@example.com", "WrongPassword1").data["non_field_errors"][0],
        }
        self.assertEqual(messages, {"Incorrect username, email, or password."})

    def test_blank_login_is_rejected(self):
        self.assertEqual(self.sign_in("   ").status_code, 400)
        self.assertEqual(self.client.post(URL, {"password": PASSWORD}, format="json").status_code, 400)

    def test_inactive_account_cannot_sign_in(self):
        self.alex.is_active = False
        self.alex.save(update_fields=["is_active"])
        self.assertEqual(self.sign_in("alex@example.com").status_code, 400)


class SignInLimitTests(APITestCase):
    def setUp(self):
        cache.clear()
        User.objects.create_user(
            username="alex", email="alex@example.com", password=PASSWORD,
            date_of_birth=date(2000, 1, 1),
        )

    def sign_in(self, login="alex", password="WrongPassword1", **headers):
        return self.client.post(URL, {"login": login, "password": password}, format="json", **headers)

    def test_ten_wrong_passwords_pause_the_account_for_fifteen_minutes(self):
        for number in range(10):
            login = "alex" if number % 2 else "ALEX@example.com"
            self.assertEqual(self.sign_in(login).status_code, 400)
        refused = self.sign_in(password=PASSWORD)
        self.assertEqual(refused.status_code, 429)
        self.assertEqual(refused.data["detail"], "Too many wrong passwords. Try again in 15 minutes.")
        self.assertIn("Retry-After", refused.headers)
        self.assertEqual(FailedSignIn.objects.count(), 10)  # Refusals don't extend the pause.
        for row in FailedSignIn.objects.all():
            FailedSignIn.objects.filter(pk=row.pk).update(created_at=row.created_at - timedelta(minutes=15))
        self.assertEqual(self.sign_in(password=PASSWORD).status_code, 200)

    def test_correct_passwords_do_not_count(self):
        for _ in range(9):
            self.sign_in()
        for _ in range(3):
            self.assertEqual(self.sign_in(password=PASSWORD).status_code, 200)
        self.assertEqual(self.sign_in().status_code, 400)
        self.assertEqual(self.sign_in().status_code, 429)

    def test_unknown_logins_pause_the_same_way_without_storing_the_text(self):
        for _ in range(10):
            self.assertEqual(self.sign_in("nobody").status_code, 400)
        self.assertEqual(self.sign_in("NOBODY").status_code, 429)
        self.assertFalse(FailedSignIn.objects.filter(key__icontains="nobody").exists())
        self.assertEqual(self.sign_in(password=PASSWORD).status_code, 200)

    def test_a_faked_forwarded_header_does_not_reset_the_ip_limit(self):
        with patch.dict(ScopedRateThrottle.THROTTLE_RATES, {"login": "2/hour"}):
            statuses = [
                self.sign_in(HTTP_X_FORWARDED_FOR=f"203.0.113.{n}").status_code for n in range(3)
            ]
        self.assertEqual(statuses, [400, 400, 429])

    def test_behind_one_proxy_only_the_address_it_added_counts(self):
        with override_settings(REST_FRAMEWORK={**settings.REST_FRAMEWORK, "NUM_PROXIES": 1}), \
                patch.dict(ScopedRateThrottle.THROTTLE_RATES, {"login": "2/hour"}):
            statuses = [
                self.sign_in(HTTP_X_FORWARDED_FOR=f"203.0.113.{n}, 198.51.100.7").status_code
                for n in range(3)
            ]
            self.assertEqual(statuses, [400, 400, 429])
            self.assertEqual(self.sign_in(HTTP_X_FORWARDED_FOR="198.51.100.8").status_code, 400)
