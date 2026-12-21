"""Validate venue images and store them under unique public object keys."""
import logging
from io import BytesIO
from uuid import uuid4

import boto3
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError
from django.conf import settings
from PIL import Image, ImageOps, UnidentifiedImageError
from rest_framework.exceptions import APIException, ValidationError

logger = logging.getLogger(__name__)
PREFIX = "venue-photos/"
MAX_BYTES = 10 * 1024 * 1024
MAX_PIXELS = 32_000_000


class PhotoStorageUnavailable(APIException):
    status_code = 503
    default_detail = "Photo storage is unavailable. Your venue was not changed. Try again."

    def __init__(self, detail=None):
        super().__init__({"detail": detail or self.default_detail, "code": "venue_photo_storage_unavailable"})


def photo_url(venue):
    if venue.photo_key and settings.R2_PUBLIC_DOMAIN:
        return f"https://{settings.R2_PUBLIC_DOMAIN}/{venue.photo_key}"
    return venue.image_url


def process_photo(upload):
    if upload.size > MAX_BYTES:
        raise ValidationError({"photo": ["Choose a photo no larger than 10 MB."]})
    try:
        with Image.open(upload, formats=("JPEG", "PNG", "WEBP")) as original:
            if original.width * original.height > MAX_PIXELS:
                raise ValidationError({"photo": ["Choose a photo smaller than 32 megapixels."]})
            image = ImageOps.exif_transpose(original)
            image.thumbnail((1600, 1600))
            has_alpha = "A" in image.getbands() or "transparency" in image.info
            image = image.convert("RGBA" if has_alpha else "RGB")
            output = BytesIO()
            image.save(output, format="WEBP", quality=82)
            return output.getvalue()
    except (UnidentifiedImageError, Image.DecompressionBombError, OSError, ValueError, SyntaxError):
        raise ValidationError({"photo": ["Choose a readable JPEG, PNG, or WebP image."]}) from None
    finally:
        upload.seek(0)


def storage_client():
    if not all((settings.R2_ACCOUNT_ID, settings.R2_ACCESS_KEY_ID,
                settings.R2_SECRET_ACCESS_KEY, settings.R2_BUCKET_NAME, settings.R2_PUBLIC_DOMAIN)):
        raise PhotoStorageUnavailable("Venue photo storage hasn't been configured on the server.")
    return boto3.client(
        "s3",
        endpoint_url=f"https://{settings.R2_ACCOUNT_ID}.r2.cloudflarestorage.com",
        aws_access_key_id=settings.R2_ACCESS_KEY_ID,
        aws_secret_access_key=settings.R2_SECRET_ACCESS_KEY,
        region_name="auto",
        config=Config(connect_timeout=5, read_timeout=15, retries={"total_max_attempts": 2}),
    )


def upload_photo(body):
    key = f"{PREFIX}{uuid4()}.webp"
    try:
        storage_client().put_object(
            Bucket=settings.R2_BUCKET_NAME, Key=key, Body=body,
            ContentType="image/webp", CacheControl="public, max-age=31536000, immutable",
        )
    except (BotoCoreError, ClientError):
        logger.warning("Venue photo upload failed for %s", key)
        raise PhotoStorageUnavailable() from None
    return key


def delete_photo(key):
    if not key.startswith(PREFIX):
        return
    try:
        storage_client().delete_object(Bucket=settings.R2_BUCKET_NAME, Key=key)
    except (BotoCoreError, ClientError, PhotoStorageUnavailable):
        logger.warning("Could not delete venue photo %s; cleanup can retry", key)
