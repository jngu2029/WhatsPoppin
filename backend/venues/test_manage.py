from datetime import date

from django.core.exceptions import ValidationError
from django.test import SimpleTestCase
from rest_framework.test import APITestCase

from users.models import User
from venues.hours import validate_hours
from venues.models import Venue

LATE = {"open": "17:00", "close": "02:00"}
WEEK = [None, LATE, LATE, LATE, LATE, LATE, {"open": "12:00", "close": "22:00"}]
NEW_VENUE = {
    "name": "  New Spot ",
    "address": "1 Main St",
    "city": "College Park",
    "state": "md",
    "latitude": "38.980700",
    "longitude": "-76.937200",
    "description": "",
    "cover_fee": "5.00",
    "image_url": "",
    "hours": WEEK,
}


class HoursValidationTests(SimpleTestCase):
    def test_accepts_unknown_closed_days_and_after_midnight(self):
        validate_hours(None)
        validate_hours(WEEK)
        validate_hours([None] * 7)

    def test_rejects_bad_shapes(self):
        for bad in [
            [],
            [LATE] * 6,
            [LATE] * 8,
            "Open until 2 am",
            [{"open": "17:00"}] + [None] * 6,
            [{"open": "5 pm", "close": "02:00"}] + [None] * 6,
            [{"open": "24:00", "close": "02:00"}] + [None] * 6,
            [{"open": "17:00", "close": "17:00"}] + [None] * 6,
            [{"open": "17:00", "close": "02:00", "extra": 1}] + [None] * 6,
        ]:
            with self.subTest(bad=bad), self.assertRaises(ValidationError):
                validate_hours(bad)


class VenueManagementTests(APITestCase):
    def setUp(self):
        def make(username, **flags):
            return User.objects.create_user(
                username=username,
                email=f"{username}@example.com",
                password="test-password",
                date_of_birth=date(2000, 1, 1),
                **flags,
            )

        self.member = make("member")
        self.staff = make("staff", is_staff=True)
        self.admin = make("admin", is_staff=True, is_superuser=True)
        self.superuser_only = make("root", is_superuser=True)
        self.venue = Venue.objects.create(
            name="Old Name", address="2 Main St", city="College Park", state="MD",
            latitude="38.98", longitude="-76.93",
        )

    def test_signed_out_and_members_cannot_create_or_edit(self):
        url = f"/api/venues/{self.venue.id}/"
        self.assertEqual(self.client.post("/api/venues/", NEW_VENUE, format="json").status_code, 401)
        self.assertEqual(self.client.get(url).status_code, 401)
        self.assertEqual(self.client.patch(url, {"name": "X"}, format="json").status_code, 401)
        self.client.force_authenticate(self.member)
        self.assertEqual(self.client.post("/api/venues/", NEW_VENUE, format="json").status_code, 403)
        self.assertEqual(self.client.get(url).status_code, 403)
        self.assertEqual(self.client.patch(url, {"name": "X"}, format="json").status_code, 403)
        self.assertEqual(Venue.objects.count(), 1)
        self.venue.refresh_from_db()
        self.assertEqual(self.venue.name, "Old Name")

    def test_staff_and_admins_can_create(self):
        for user in [self.staff, self.admin, self.superuser_only]:
            with self.subTest(user=user.username):
                self.client.force_authenticate(user)
                response = self.client.post("/api/venues/", NEW_VENUE, format="json")
                self.assertEqual(response.status_code, 201, response.data)
                venue = Venue.objects.get(id=response.data["id"])
                self.assertEqual(venue.name, "New Spot")
                self.assertEqual(venue.state, "MD")
                self.assertEqual(venue.hours, WEEK)

    def test_staff_can_load_and_edit(self):
        self.client.force_authenticate(self.staff)
        url = f"/api/venues/{self.venue.id}/"
        loaded = self.client.get(url)
        self.assertEqual(loaded.status_code, 200)
        self.assertEqual(loaded.data["name"], "Old Name")
        self.assertIsNone(loaded.data["hours"])
        response = self.client.patch(url, {"name": "New Name", "hours": WEEK}, format="json")
        self.assertEqual(response.status_code, 200, response.data)
        self.venue.refresh_from_db()
        self.assertEqual(self.venue.name, "New Name")
        self.assertEqual(self.venue.hours, WEEK)
        public = self.client.get("/api/venues/").data[0]
        self.assertEqual(public["hours"], WEEK)

    def test_rejects_bad_values_with_field_errors(self):
        self.client.force_authenticate(self.admin)
        bad = {
            **NEW_VENUE,
            "name": "  ",
            "state": "Maryland",
            "latitude": "91",
            "cover_fee": "-1",
            "image_url": "not a url",
            "hours": [LATE] * 6,
        }
        response = self.client.post("/api/venues/", bad, format="json")
        self.assertEqual(response.status_code, 400)
        self.assertEqual(
            set(response.data),
            {"name", "state", "latitude", "cover_fee", "image_url", "hours"},
        )
        self.assertEqual(Venue.objects.count(), 1)

    def test_public_list_stays_open(self):
        self.assertEqual(self.client.get("/api/venues/").status_code, 200)
