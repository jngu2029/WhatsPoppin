import json
from copy import deepcopy
from datetime import date
from io import BytesIO
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

from django.core.cache import cache
from django.core.exceptions import ValidationError
from django.test import SimpleTestCase, override_settings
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
    "zip_code": "20740",
    "description": "",
    "cover_fee": "5.00",
    "image_url": "",
    "hours": WEEK,
}
ADDRESS_FIELDS = ("address", "city", "state", "zip_code")
CHECK_ADDRESS_URL = "/api/venues/check-address/"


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


@override_settings(
    GEOCODIO_ADDRESS_VALIDATION_API_KEY="test-key",
    PASSWORD_HASHERS=["django.contrib.auth.hashers.MD5PasswordHasher"],
    CACHES={"default": {
        "BACKEND": "django.core.cache.backends.locmem.LocMemCache",
        "LOCATION": "venue-management-tests",
    }},
)
class VenueManagementTests(APITestCase):
    def setUp(self):
        cache.clear()
        self.match = {
            "address_components": {
                "number": "1", "formatted_street": "Main St", "city": "College Park",
                "state_province": "MD", "postal_code": "20740", "country": "US",
            },
            "location": {"lat": 38.9807124, "lng": -76.9372236},
            "accuracy": 1,
            "accuracy_type": "rooftop",
        }
        self.results = [self.match]
        self.lookup = self.enterContext(patch("venues.address_validation.urlopen"))
        self.lookup.side_effect = lambda *args, **kwargs: BytesIO(
            json.dumps({"results": self.results}).encode()
        )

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
            zip_code="20740", latitude="38.9807", longitude="-76.9372",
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
                self.assertEqual(response.data["latitude"], "38.980712")
                self.assertEqual(response.data["longitude"], "-76.937224")
        request = self.lookup.call_args.args[0]
        self.assertEqual(request.get_header("Authorization"), "Bearer test-key")
        self.assertEqual(parse_qs(urlsplit(request.full_url).query), {
            "street": ["1 Main St"], "city": ["College Park"], "state_province": ["MD"],
            "postal_code": ["20740"], "country": ["US"],
        })

    def test_staff_can_load_and_edit(self):
        self.client.force_authenticate(self.staff)
        url = f"/api/venues/{self.venue.id}/"
        loaded = self.client.get(url)
        self.assertEqual(loaded.status_code, 200)
        self.assertEqual(loaded.data["name"], "Old Name")
        self.assertIsNone(loaded.data["hours"])
        response = self.client.patch(
            url, {
                "name": "New Name", "hours": WEEK, "address": "2 Main St",
                "city": "College Park", "state": "MD", "zip_code": "20740",
            }, format="json",
        )
        self.assertEqual(response.status_code, 200, response.data)
        self.venue.refresh_from_db()
        self.assertEqual(self.venue.name, "New Name")
        self.assertEqual(self.venue.hours, WEEK)
        public = self.client.get("/api/venues/").data[0]
        self.assertEqual(public["hours"], WEEK)
        self.assertEqual(public["latitude"], "38.980700")
        self.assertEqual(public["longitude"], "-76.937200")
        self.lookup.assert_not_called()

    def test_create_requires_name_and_every_location_field(self):
        self.client.force_authenticate(self.staff)
        for field in ("name", "address", "city", "state", "zip_code"):
            missing = NEW_VENUE.copy()
            del missing[field]
            for payload in (missing, {**missing, field: " "}):
                with self.subTest(field=field, payload=payload):
                    response = self.client.post("/api/venues/", payload, format="json")
                    self.assertEqual(response.status_code, 400)
                    self.assertIn(field, response.data)
        self.lookup.assert_not_called()

    def test_edit_requires_zip_code_and_preserves_leading_zero(self):
        Venue.objects.filter(pk=self.venue.pk).update(zip_code="")
        self.client.force_authenticate(self.staff)
        url = f"/api/venues/{self.venue.id}/"
        self.assertEqual(self.client.get(url).data["zip_code"], "")
        for payload in ({"name": "New Name"}, {"zip_code": ""}, {"zip_code": "1234"}):
            with self.subTest(payload=payload):
                invalid = self.client.patch(url, payload, format="json")
                self.assertEqual(invalid.status_code, 400)
                self.assertIn("zip_code", invalid.data)
        self.match["address_components"].update(
            number="2", city="Boston", state_province="MA", postal_code="02108",
        )
        self.match["fields"] = {"zip4": {"zip9": ["02108-1234"], "exact_match": True}}
        response = self.client.patch(
            url, {"city": "Boston", "state": "MA", "zip_code": "02108-1234"}, format="json",
        )
        self.assertEqual(response.status_code, 200, response.data)
        self.venue.refresh_from_db()
        self.assertEqual(self.venue.zip_code, "02108-1234")
        self.assertEqual(self.client.get("/api/venues/").data[0]["zip_code"], "02108-1234")
        request = self.lookup.call_args.args[0]
        self.assertEqual(parse_qs(urlsplit(request.full_url).query)["fields"], ["zip4"])

    def test_rejects_bad_values_with_field_errors(self):
        self.client.force_authenticate(self.admin)
        bad = {
            **NEW_VENUE,
            "name": "  ",
            "state": "Maryland",
            "cover_fee": "-1",
            "image_url": "not a url",
            "hours": [LATE] * 6,
        }
        response = self.client.post("/api/venues/", bad, format="json")
        self.assertEqual(response.status_code, 400)
        self.assertEqual(
            set(response.data),
            {"name", "state", "cover_fee", "image_url", "hours"},
        )
        self.assertEqual(Venue.objects.count(), 1)

    def test_public_list_stays_open(self):
        self.assertEqual(self.client.get("/api/venues/").status_code, 200)
        self.lookup.assert_not_called()

    def test_staff_can_check_address_without_saving_and_reuse_the_lookup(self):
        self.client.force_authenticate(self.staff)
        address = {name: NEW_VENUE[name] for name in ADDRESS_FIELDS}
        checked = self.client.post(CHECK_ADDRESS_URL, address, format="json")
        self.assertEqual(checked.status_code, 204, checked.data)
        self.assertEqual(Venue.objects.count(), 1)
        created = self.client.post("/api/venues/", NEW_VENUE, format="json")
        self.assertEqual(created.status_code, 201, created.data)
        self.lookup.assert_called_once()

        changed = self.client.post("/api/venues/", {**NEW_VENUE, "zip_code": "20741"}, format="json")
        self.assertEqual(changed.status_code, 400, changed.data)
        self.assertIn("zip_code", changed.data)
        self.assertEqual(self.lookup.call_count, 2)

    def test_address_check_rejects_unknown_address_and_invalid_field_formats(self):
        self.client.force_authenticate(self.staff)
        address = {name: NEW_VENUE[name] for name in ADDRESS_FIELDS}
        bad_format = self.client.post(CHECK_ADDRESS_URL, {
            **address, "city": " ", "state": "Maryland", "zip_code": "2074",
        }, format="json")
        self.assertEqual(bad_format.status_code, 400)
        self.assertEqual(set(bad_format.data), {"city", "state", "zip_code"})
        self.lookup.assert_not_called()
        self.results.clear()
        unmatched = self.client.post(CHECK_ADDRESS_URL, address, format="json")
        self.assertEqual(unmatched.status_code, 400)
        self.assertIn("address", unmatched.data)
        self.assertEqual(Venue.objects.count(), 1)

    def test_address_check_requires_staff_or_admin(self):
        self.assertEqual(self.client.post(CHECK_ADDRESS_URL, {}, format="json").status_code, 401)
        self.client.force_authenticate(self.member)
        self.assertEqual(self.client.post(CHECK_ADDRESS_URL, {}, format="json").status_code, 403)
        self.lookup.assert_not_called()

    def test_rejects_street_only_match_and_does_not_save(self):
        self.client.force_authenticate(self.staff)
        self.match["accuracy_type"] = "street_center"
        response = self.client.post("/api/venues/", NEW_VENUE, format="json")
        self.assertEqual(response.status_code, 400)
        self.assertIn("address", response.data)
        self.assertEqual(Venue.objects.count(), 1)

    def test_rejects_a_corrected_street_number(self):
        self.client.force_authenticate(self.staff)
        self.match["address_components"]["number"] = "11"
        response = self.client.post("/api/venues/", NEW_VENUE, format="json")
        self.assertEqual(response.status_code, 400)
        self.assertIn("address", response.data)

    def test_rejects_mismatched_city_state_and_zip_extension(self):
        self.client.force_authenticate(self.staff)
        payload = {**NEW_VENUE, "city": "Baltimore", "state": "VA", "zip_code": "20740-9999"}
        response = self.client.post("/api/venues/", payload, format="json")
        self.assertEqual(response.status_code, 400)
        self.assertEqual(set(response.data), {"city", "state", "zip_code"})

    def test_address_change_updates_the_public_pin_and_ignores_client_coordinates(self):
        self.client.force_authenticate(self.staff)
        url = f"/api/venues/{self.venue.id}/"
        response = self.client.patch(
            url, {"address": "1 Main St", "latitude": "0", "longitude": "0"}, format="json",
        )
        self.assertEqual(response.status_code, 200, response.data)
        self.venue.refresh_from_db()
        self.assertEqual(self.venue.address, "1 Main St")
        public = self.client.get("/api/venues/").data[0]
        self.assertEqual(public["latitude"], "38.980712")
        self.assertEqual(public["longitude"], "-76.937224")

    def test_rejects_an_ambiguous_change_and_preserves_saved_address_and_pin(self):
        self.client.force_authenticate(self.staff)
        other_match = deepcopy(self.match)
        other_match["location"]["lat"] = 38.99
        self.results.append(other_match)
        url = f"/api/venues/{self.venue.id}/"
        response = self.client.patch(url, {"address": "1 Main St"}, format="json")
        self.assertEqual(response.status_code, 400)
        self.assertIn("multiple locations", response.data["address"][0])
        self.venue.refresh_from_db()
        self.assertEqual(self.venue.address, "2 Main St")
        self.assertEqual(str(self.venue.latitude), "38.980700")
        self.assertEqual(str(self.venue.longitude), "-76.937200")

    def test_accepts_nearby_results_for_the_same_building(self):
        self.client.force_authenticate(self.staff)
        other_match = deepcopy(self.match)
        other_match["location"]["lat"] = 38.9808
        other_match["accuracy_type"] = "point"
        self.results.insert(0, other_match)
        response = self.client.post("/api/venues/", NEW_VENUE, format="json")
        self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(response.data["latitude"], "38.980712")

    @override_settings(GEOCODIO_ADDRESS_VALIDATION_API_KEY="")
    def test_missing_address_service_configuration_blocks_save(self):
        self.client.force_authenticate(self.staff)
        response = self.client.post("/api/venues/", NEW_VENUE, format="json")
        self.assertEqual(response.status_code, 503)
        self.lookup.assert_not_called()
        self.assertEqual(Venue.objects.count(), 1)

    def test_address_service_timeout_blocks_save_and_can_be_retried(self):
        self.client.force_authenticate(self.staff)
        successful_reply = self.lookup.side_effect
        self.lookup.side_effect = TimeoutError
        response = self.client.post("/api/venues/", NEW_VENUE, format="json")
        self.assertEqual(response.status_code, 503)
        self.assertEqual(Venue.objects.count(), 1)
        self.lookup.side_effect = successful_reply
        response = self.client.post("/api/venues/", NEW_VENUE, format="json")
        self.assertEqual(response.status_code, 201, response.data)
