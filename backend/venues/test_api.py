from datetime import date, timedelta
from django.utils import timezone
from django.core.cache import cache
from rest_framework.test import APITestCase
from users.models import User
from venues.models import Venue
from reports.models import CrowdReport


class MobileAPITests(APITestCase):
    def setUp(self):
        cache.clear()
        self.user = User.objects.create_user(username="reporter", email="reporter@example.com", password="test-password", date_of_birth=date(2000, 1, 1))
        self.other = User.objects.create_user(username="other", email="other@example.com", password="test-password", date_of_birth=date(2000, 1, 1))
        self.venue = Venue.objects.create(name="Test Bar", address="Test Street", city="College Park", state="MD", latitude="38.98", longitude="-76.93")

    def login(self):
        response = self.client.post("/api/auth/sign-in/", {"username": "reporter", "password": "test-password"})
        self.assertEqual(response.status_code, 200)
        self.client.credentials(HTTP_AUTHORIZATION=f"Token {response.data['token']}")
        return response.data["token"]

    def test_public_discovery_and_authenticated_report(self):
        self.assertEqual(self.client.get("/api/venues/").status_code, 200)
        self.assertEqual(self.client.post("/api/reports/", {"venue": self.venue.id, "crowd_level": 3, "wait_time": 5}).status_code, 401)
        self.login()
        response = self.client.post("/api/reports/", {"venue": self.venue.id, "crowd_level": 3, "wait_time": 5, "user": self.other.id})
        self.assertEqual(response.status_code, 201)
        self.assertEqual(CrowdReport.objects.get().user, self.user)
        venue = self.client.get("/api/venues/").data[0]
        self.assertEqual(venue["reports"][0]["crowd_level"], 3)
        mine = self.client.get("/api/reports/mine/").data[0]
        self.assertEqual(mine["level"], 2)
        self.assertIsNone(mine["wait"])
        self.assertTrue(mine["mine"])

    def test_my_report_total_includes_reports_outside_history_limit(self):
        CrowdReport.objects.bulk_create([
            CrowdReport(user=self.user, venue=self.venue, crowd_level=3, wait_time=5)
            for _ in range(101)
        ])
        CrowdReport.objects.create(
            user=self.other, venue=self.venue, crowd_level=3, wait_time=5
        )
        self.client.force_authenticate(self.user)
        response = self.client.get("/api/reports/mine/?include_total=1")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["total"], 101)
        self.assertEqual(len(response.data["reports"]), 100)

    def test_public_reports_show_author_roles_without_account_details(self):
        report = CrowdReport.objects.create(
            user=self.user, venue=self.venue, crowd_level=3, wait_time=5
        )
        for staff, superuser, role in [
            (False, False, "Community member"),
            (True, False, "Staff"),
            (True, True, "Admin"),
        ]:
            with self.subTest(role=role):
                User.objects.filter(pk=self.user.pk).update(is_staff=staff, is_superuser=superuser)
                response = self.client.get("/api/venues/")
                public_report = response.data[0]["reports"][0]
                self.assertEqual(public_report["id"], report.pk)
                self.assertEqual(public_report["author_role"], role)
                for field in ("user", "username", "email"):
                    self.assertNotIn(field, public_report)

    def test_report_cooldown_is_per_user_across_venues(self):
        self.client.force_authenticate(self.user)
        data = {"venue": self.venue.id, "crowd_level": 3, "wait_time": 5}
        url = "/api/reports/"
        self.assertEqual(self.client.post(url, data).status_code, 201)
        blocked = self.client.post(url, data)
        self.assertEqual(blocked.status_code, 429)
        self.assertIn("Retry-After", blocked)
        self.assertEqual(CrowdReport.objects.count(), 1)

        other_venue = Venue.objects.create(name="Other Bar", address="Second Street", city="College Park", state="MD", latitude="38.98", longitude="-76.93")
        other_data = {**data, "venue": other_venue.id}
        self.assertEqual(self.client.post(url, other_data).status_code, 429)
        self.assertEqual(CrowdReport.objects.count(), 1)
        self.client.force_authenticate(self.other)
        self.assertEqual(self.client.post(url, data).status_code, 201)

        CrowdReport.objects.filter(user=self.user, venue=self.venue).update(
            created_at=timezone.now() - timedelta(minutes=5)
        )
        self.client.force_authenticate(self.user)
        self.assertEqual(self.client.post(url, other_data).status_code, 201)

    def test_staff_can_report_at_same_venue_twice(self):
        self.user.is_staff = True
        self.user.save(update_fields=["is_staff"])
        self.client.force_authenticate(self.user)
        data = {"venue": self.venue.id, "crowd_level": 3, "wait_time": 5}
        for _ in range(2):
            self.assertEqual(self.client.post("/api/reports/", data).status_code, 201)

    def test_report_validation(self):
        self.login()
        for level in [-1, 6, "packed"]:
            self.assertEqual(self.client.post("/api/reports/", {"venue": self.venue.id, "crowd_level": level, "wait_time": 5}).status_code, 400)
        self.assertEqual(self.client.post("/api/reports/", {"venue": 9999, "crowd_level": 1, "wait_time": 5}).status_code, 400)

    def test_favorites_are_private_and_idempotent(self):
        self.login()
        path = f"/api/favorites/{self.venue.id}/"
        for _ in range(2):
            self.assertEqual(self.client.put(path).status_code, 200)
        self.assertEqual(self.client.get("/api/favorites/").data, [self.venue.id])
        self.client.force_authenticate(self.other)
        self.assertEqual(self.client.get("/api/favorites/").data, [])
        self.client.delete(path)
        self.client.force_authenticate(self.user)
        self.assertEqual(self.client.get("/api/favorites/").data, [self.venue.id])
        self.assertEqual(self.client.delete(path).status_code, 204)
        self.assertEqual(self.client.get("/api/favorites/").data, [])

    def test_signout_revokes_token(self):
        self.login()
        self.assertEqual(self.client.post("/api/auth/sign-out/").status_code, 204)
        self.assertEqual(self.client.get("/api/favorites/").status_code, 401)

    def test_bad_login(self):
        self.assertEqual(self.client.post("/api/auth/sign-in/", {"username": "reporter", "password": "wrong"}).status_code, 400)
