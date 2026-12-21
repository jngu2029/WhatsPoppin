"""Public venue discovery, plus creating and editing venues for staff and admins."""
import hashlib
import json
from uuid import UUID

from django.db import transaction
from django.db.models import Prefetch
from rest_framework import generics, status
from rest_framework.exceptions import NotFound, ValidationError
from rest_framework.permissions import AllowAny, BasePermission
from rest_framework.response import Response
from reports.models import CrowdReport
from venues.address_validation import geocode_venue_address
from venues.models import Venue, VenueSubmission
from venues.photos import MAX_BYTES, delete_photo, process_photo, upload_photo
from venues.serializers import VenueAddressSerializer, VenueSerializer, VenueWriteSerializer


class IsStaffOrAdmin(BasePermission):
    """Staff status or superuser status, the same accounts labeled Staff or Admin."""

    def has_permission(self, request, view):
        user = request.user
        return bool(user and user.is_authenticated and (user.is_staff or user.is_superuser))


class VenuePhotoSave:
    """The editor uses multipart requests with a recoverable submission ID."""

    def save_submission(self, request, target_id=None):
        try:
            return self._save_submission(request, target_id)
        except (ValidationError, NotFound) as error:
            fields = error.detail if isinstance(error.detail, dict) else {"detail": error.detail}
            error.detail = {**fields, "code": "venue_submission_rejected"}
            raise

    def _save_submission(self, request, target_id):
        try:
            key = UUID(request.data["submission_id"])
            data = json.loads(request.data["venue"])
            if not isinstance(data, dict):
                raise ValueError
        except (KeyError, TypeError, ValueError, AttributeError):
            raise ValidationError({"detail": "Invalid venue submission."}) from None
        action = data.pop("photo_action", "keep")
        uploads = request.FILES.getlist("photo")
        if action not in ("keep", "replace", "remove") or len(uploads) != int(action == "replace"):
            raise ValidationError({"photo": ["Choose one photo or remove the current photo."]})
        photo = uploads[0] if uploads else None
        if photo and photo.size > MAX_BYTES:
            raise ValidationError({"photo": ["Choose a photo no larger than 10 MB."]})
        fingerprint = hashlib.sha256(json.dumps(
            [request.method, target_id, action, data], sort_keys=True, allow_nan=True,
        ).encode())
        if photo:
            for chunk in photo.chunks():
                fingerprint.update(chunk)
            photo.seek(0)

        with transaction.atomic():
            submission, _ = VenueSubmission.objects.select_for_update().get_or_create(
                user=request.user, key=key,
                defaults={"fingerprint": fingerprint.hexdigest(), "target_id": target_id},
            )
            if submission.fingerprint != fingerprint.hexdigest():
                return Response({"detail": "This submission ID already belongs to a different save."},
                                status=status.HTTP_409_CONFLICT)
            if submission.saved_id:
                saved = Venue.objects.filter(pk=submission.saved_id).first()
                result = self.get_serializer(saved).data if saved else {"id": submission.saved_id}
            else:
                venue = None
                if target_id is not None:
                    venue = Venue.objects.select_for_update().filter(pk=target_id).first()
                    if venue is None:
                        raise NotFound("This venue no longer exists.")
                serializer = self.get_serializer(venue, data=data, partial=request.method == "PATCH")
                serializer.is_valid(raise_exception=True)
                old_key = venue.photo_key if venue else ""
                changes = {}
                if action != "keep":
                    changes = {"photo_key": upload_photo(process_photo(photo)) if photo else "", "image_url": ""}
                saved = serializer.save(**changes)
                submission.saved_id = saved.pk
                submission.save(update_fields=["saved_id"])
                if action != "keep" and old_key:
                    transaction.on_commit(lambda: delete_photo(old_key), robust=True)
                result = serializer.data
        return Response(result, status=status.HTTP_200_OK if target_id is not None else status.HTTP_201_CREATED)


class VenueList(VenuePhotoSave, generics.ListCreateAPIView):
    """GET is public. POST creates a venue and is limited to staff and admins."""

    pagination_class = None

    def get_permissions(self):
        if self.request.method == "GET":
            return [AllowAny()]
        return [IsStaffOrAdmin()]

    def get_serializer_class(self):
        if self.request.method == "GET":
            return VenueSerializer
        return VenueWriteSerializer

    def get_queryset(self):
        return Venue.objects.prefetch_related(Prefetch(
            "crowd_reports",
            queryset=CrowdReport.objects.select_related("user").order_by("-created_at")[:100],
            to_attr="preview_reports",
        ))

    def create(self, request, *args, **kwargs):
        if request.content_type.startswith("multipart/form-data"):
            return self.save_submission(request)
        return super().create(request, *args, **kwargs)


class VenueDetail(VenuePhotoSave, generics.RetrieveUpdateAPIView):
    """The editable fields of one venue, for staff and admins to load and change."""

    permission_classes = [IsStaffOrAdmin]
    serializer_class = VenueWriteSerializer
    queryset = Venue.objects.all()

    def update(self, request, *args, **kwargs):
        if request.content_type.startswith("multipart/form-data"):
            return self.save_submission(request, target_id=self.kwargs["pk"])
        return super().update(request, *args, **kwargs)


class VenueSubmissionStatus(generics.GenericAPIView):
    permission_classes = [IsStaffOrAdmin]

    def get(self, request, key):
        submission = VenueSubmission.objects.filter(user=request.user, key=key).first()
        if submission is None or submission.saved_id is None:
            raise NotFound("No completed save found for this submission.")
        return Response({"id": submission.saved_id})


class VenueAddressCheck(generics.GenericAPIView):
    """Check an address without creating or updating a venue."""

    permission_classes = [IsStaffOrAdmin]
    serializer_class = VenueAddressSerializer

    def post(self, request):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        geocode_venue_address(**serializer.validated_data)
        return Response(status=status.HTTP_204_NO_CONTENT)
