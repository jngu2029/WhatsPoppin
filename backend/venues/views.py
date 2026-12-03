"""Public venue discovery, plus creating and editing venues for staff and admins."""
from django.db.models import Prefetch
from rest_framework import generics, status
from rest_framework.permissions import AllowAny, BasePermission
from rest_framework.response import Response
from reports.models import CrowdReport
from venues.address_validation import geocode_venue_address
from venues.models import Venue
from venues.serializers import VenueAddressSerializer, VenueSerializer, VenueWriteSerializer


class IsStaffOrAdmin(BasePermission):
    """Staff status or superuser status, the same accounts labeled Staff or Admin."""

    def has_permission(self, request, view):
        user = request.user
        return bool(user and user.is_authenticated and (user.is_staff or user.is_superuser))


class VenueList(generics.ListCreateAPIView):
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


class VenueDetail(generics.RetrieveUpdateAPIView):
    """The editable fields of one venue, for staff and admins to load and change."""

    permission_classes = [IsStaffOrAdmin]
    serializer_class = VenueWriteSerializer
    queryset = Venue.objects.all()


class VenueAddressCheck(generics.GenericAPIView):
    """Check an address without creating or updating a venue."""

    permission_classes = [IsStaffOrAdmin]
    serializer_class = VenueAddressSerializer

    def post(self, request):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        geocode_venue_address(**serializer.validated_data)
        return Response(status=status.HTTP_204_NO_CONTENT)
