from datetime import timedelta

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.utils import timezone

from venues.models import Venue
from venues.photos import PREFIX, PhotoStorageUnavailable, storage_client


class Command(BaseCommand):
    help = "Find unreferenced R2 venue photos older than 24 hours."

    def add_arguments(self, parser):
        parser.add_argument("--delete", action="store_true", help="Delete the objects found.")

    def handle(self, *args, **options):
        try:
            client = storage_client()
        except PhotoStorageUnavailable as error:
            raise CommandError(str(error.detail["detail"])) from None
        cutoff = timezone.now() - timedelta(days=1)
        bucket = settings.R2_BUCKET_NAME
        pages = client.get_paginator("list_objects_v2").paginate(Bucket=bucket, Prefix=PREFIX)
        for page in pages:
            for obj in page.get("Contents", []):
                key = obj["Key"]
                if obj["LastModified"] >= cutoff or Venue.objects.filter(photo_key=key).exists():
                    continue
                if options["delete"]:
                    client.delete_object(Bucket=bucket, Key=key)
                    self.stdout.write(f"Deleted {key}")
                else:
                    self.stdout.write(f"Would delete {key}")
