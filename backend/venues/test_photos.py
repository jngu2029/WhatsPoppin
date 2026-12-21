import json
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from io import BytesIO
from threading import Barrier
from unittest import skipUnless
from unittest.mock import patch
from uuid import uuid4

from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import connection, connections
from django.test import TransactionTestCase, override_settings
from PIL import Image
from rest_framework.test import APIClient, APITestCase

from users.models import User
from venues.models import Venue, VenueSubmission
from venues.photos import PhotoStorageUnavailable
from venues.test_manage import NEW_VENUE, WEEK


def photo_file():
    content = BytesIO()
    Image.new("RGB", (1800, 500), "purple").save(content, format="JPEG")
    return SimpleUploadedFile("venue.jpg", content.getvalue(), content_type="image/jpeg")


@override_settings(R2_PUBLIC_DOMAIN="media.example.com")
class VenuePhotoTests(APITestCase):
    def setUp(self):
        self.staff = User.objects.create_user(
            username="staff", email="staff@example.com", date_of_birth=date(2000, 1, 1), is_staff=True,
        )
        self.client.force_authenticate(self.staff)
        self.geocode = self.enterContext(patch("venues.serializers.geocode_venue_address", return_value=(39, -77)))
        self.r2 = self.enterContext(patch("venues.photos.storage_client")).return_value

    def submit(self, key, data, photo=None, venue=None):
        payload = {"submission_id": str(key), "venue": json.dumps(data)}
        if photo is not None:
            payload["photo"] = photo
        if venue:
            return self.client.patch(f"/api/venues/{venue.pk}/", payload, format="multipart")
        return self.client.post("/api/venues/", payload, format="multipart")

    def test_create_resume_and_replay_upload_once(self):
        key = uuid4()
        url = f"/api/venues/submissions/{key}/"
        data = {**NEW_VENUE, "photo_action": "replace"}
        self.assertEqual(self.client.get(url).status_code, 404)
        first = self.submit(key, data, photo_file())
        self.assertEqual(first.status_code, 201, first.data)
        self.assertEqual(first.data["hours"], WEEK)
        venue = Venue.objects.get()
        self.assertEqual(self.client.get(url).data, {"id": venue.pk})
        replay = self.submit(key, data, photo_file())
        self.assertEqual(replay.status_code, 201, replay.data)
        self.assertEqual(replay.data["id"], venue.pk)
        self.assertEqual(self.submit(key, {**data, "name": "Different"}, photo_file()).status_code, 409)
        self.assertEqual(Venue.objects.count(), 1)
        self.r2.put_object.assert_called_once()
        upload = self.r2.put_object.call_args.kwargs
        self.assertEqual(upload["Key"], venue.photo_key)
        with Image.open(BytesIO(upload["Body"])) as image:
            self.assertEqual(image.format, "WEBP")
            self.assertEqual(image.width, 1600)
        self.assertEqual(self.client.get("/api/venues/").data[0]["image_url"],
                         f"https://media.example.com/{venue.photo_key}")

    def test_interrupted_replacement_preserves_old_photo_and_can_retry(self):
        venue = Venue.objects.create(
            name="Existing", address="1 Main St", city="College Park", state="MD",
            zip_code="20740", latitude=39, longitude=-77, photo_key="venue-photos/old.webp",
        )
        key = uuid4()
        data = {"photo_action": "replace"}
        with patch("venues.views.upload_photo", side_effect=PhotoStorageUnavailable):
            failed = self.submit(key, data, photo_file(), venue)
        self.assertEqual(failed.status_code, 503, failed.data)
        self.assertEqual(failed.data["code"], "venue_photo_storage_unavailable")
        venue.refresh_from_db()
        self.assertEqual(venue.photo_key, "venue-photos/old.webp")
        self.assertFalse(VenueSubmission.objects.exists())
        self.r2.delete_object.assert_not_called()
        with self.captureOnCommitCallbacks(execute=True):
            retried = self.submit(key, data, photo_file(), venue)
        self.assertEqual(retried.status_code, 200, retried.data)
        self.r2.delete_object.assert_called_once()
        self.assertEqual(self.r2.delete_object.call_args.kwargs["Key"], "venue-photos/old.webp")

    def test_legacy_photo_removal_and_invalid_image(self):
        venue = Venue.objects.create(
            name="Existing", address="1 Main St", city="College Park", state="MD",
            zip_code="20740", latitude=39, longitude=-77, image_url="https://legacy.example.org/venue.jpg",
        )
        self.assertEqual(self.client.get(f"/api/venues/{venue.pk}/").data["image_url"], venue.image_url)
        bogus = SimpleUploadedFile("bad.jpg", b"not an image", content_type="image/jpeg")
        bad = self.submit(uuid4(), {"photo_action": "replace"}, bogus, venue)
        self.assertEqual(bad.status_code, 400)
        self.assertIn("photo", bad.data)
        self.assertFalse(VenueSubmission.objects.exists())
        clean = self.submit(uuid4(), {"photo_action": "remove"}, venue=venue)
        self.assertEqual(clean.data["image_url"], "")
        self.r2.put_object.assert_not_called()

    def test_submission_status_is_private_and_writes_require_staff(self):
        key = uuid4()
        self.assertEqual(self.submit(key, NEW_VENUE).status_code, 201)
        other = User.objects.create_user(
            username="other", email="other@example.com", date_of_birth=date(2000, 1, 1), is_staff=True,
        )
        self.client.force_authenticate(other)
        url = f"/api/venues/submissions/{key}/"
        self.assertEqual(self.client.get(url).status_code, 404)
        other.is_staff = False
        self.assertEqual(self.client.get(url).status_code, 403)
        self.assertEqual(self.submit(uuid4(), NEW_VENUE).status_code, 403)


@skipUnless(connection.vendor == "postgresql", "Requires PostgreSQL row locks")
class ConcurrentVenuePhotoTests(TransactionTestCase):
    def test_concurrent_retries_create_one_venue_and_upload_once(self):
        staff = User.objects.create_user(
            username="staff", email="staff@example.com", date_of_birth=date(2000, 1, 1), is_staff=True,
        )
        key = str(uuid4())
        start = Barrier(2)

        def submit():
            try:
                client = APIClient()
                client.force_authenticate(staff)
                start.wait(timeout=10)
                return client.post("/api/venues/", {
                    "submission_id": key,
                    "venue": json.dumps({**NEW_VENUE, "photo_action": "replace"}),
                    "photo": photo_file(),
                }, format="multipart")
            finally:
                connections.close_all()

        with (
            patch("venues.serializers.geocode_venue_address", return_value=(39, -77)),
            patch("venues.views.upload_photo", return_value="venue-photos/new.webp") as upload,
            ThreadPoolExecutor(max_workers=2) as workers,
        ):
            futures = [workers.submit(submit) for _ in range(2)]
            response_a, response_b = [future.result(timeout=20) for future in futures]
            self.assertEqual(response_a.status_code, 201, response_a.data)
            self.assertEqual(response_b.status_code, 201, response_b.data)
            self.assertEqual(response_a.data["id"], response_b.data["id"])
            self.assertEqual(Venue.objects.count(), 1)
            upload.assert_called_once()
