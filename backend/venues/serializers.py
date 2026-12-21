import math
import re

from rest_framework import serializers
from reports.consensus import venue_consensus
from reports.models import CrowdReport
from reports.verification import is_nearby
from venues.address_validation import geocode_venue_address
from venues.models import Venue
from venues.photos import photo_url


class CrowdReportSerializer(serializers.ModelSerializer):
    author_role = serializers.SerializerMethodField()
    # Optional, write-only. Used once to set verified_nearby, never saved or returned.
    latitude = serializers.FloatField(write_only=True, required=False, min_value=-90, max_value=90)
    longitude = serializers.FloatField(write_only=True, required=False, min_value=-180, max_value=180)

    class Meta:
        model = CrowdReport
        fields = ["id", "venue", "crowd_level", "wait_time", "comment", "verified_nearby", "created_at", "latitude", "longitude", "author_role"]
        read_only_fields = ["id", "verified_nearby", "created_at"]

    def get_author_role(self, report):
        return report.user.role_label or "Community member"

    def validate(self, attrs):
        latitude, longitude = attrs.get("latitude"), attrs.get("longitude")
        if (latitude is None) != (longitude is None):
            raise serializers.ValidationError("Send both latitude and longitude, or neither.")
        # min/max checks let NaN through, so reject non-finite numbers explicitly.
        if latitude is not None and not (math.isfinite(latitude) and math.isfinite(longitude)):
            raise serializers.ValidationError("Latitude and longitude must be real numbers.")
        return attrs

    def create(self, validated_data):
        latitude = validated_data.pop("latitude", None)
        longitude = validated_data.pop("longitude", None)
        validated_data["verified_nearby"] = is_nearby(validated_data["venue"], latitude, longitude)
        return super().create(validated_data)


class VenueSerializer(serializers.ModelSerializer):
    reports = serializers.SerializerMethodField()
    crowd = serializers.SerializerMethodField()
    image_url = serializers.SerializerMethodField()

    class Meta:
        model = Venue
        fields = ["id", "name", "address", "city", "state", "zip_code", "latitude", "longitude", "description", "cover_fee", "image_url", "hours", "crowd", "reports"]

    def get_reports(self, obj):
        return CrowdReportSerializer(obj.preview_reports[:100], many=True).data

    def get_crowd(self, obj):
        return venue_consensus(obj.preview_reports)

    def get_image_url(self, obj):
        return photo_url(obj)


class VenueAddressSerializer(serializers.ModelSerializer):
    """The same address fields are validated by the check and write endpoints."""

    address_fields = ("address", "city", "state", "zip_code")

    class Meta:
        model = Venue
        fields = ("address", "city", "state", "zip_code")

    def validate_state(self, value):
        value = value.strip().upper()
        if not re.fullmatch(r"[A-Z]{2}", value):
            raise serializers.ValidationError("Use the two-letter state code, like MD.")
        return value


class VenueWriteSerializer(VenueAddressSerializer):
    """What staff and admins send to create or edit a venue."""

    class Meta:
        model = Venue
        fields = ["id", "name", "address", "city", "state", "zip_code", "latitude", "longitude", "description", "cover_fee", "image_url", "hours"]
        read_only_fields = ["id", "latitude", "longitude"]

    def validate(self, attrs):
        values = attrs.copy()
        errors = {}
        if self.instance:
            for name in ("name", *self.address_fields):
                if name in values:
                    continue
                try:
                    value = self.fields[name].run_validation(getattr(self.instance, name))
                    if name == "state":
                        value = self.validate_state(value)
                    values[name] = value
                except serializers.ValidationError as exc:
                    errors[name] = exc.detail
        if errors:
            raise serializers.ValidationError(errors)
        address = {name: values[name] for name in self.address_fields}
        if self.instance is None or any(
            value != getattr(self.instance, name) for name, value in address.items()
        ):
            latitude, longitude = geocode_venue_address(**address)
            attrs.update(address, latitude=latitude, longitude=longitude)
        else:
            for name in self.address_fields:
                attrs.pop(name, None)
        return attrs

    def update(self, instance, validated_data):
        # Update the address and pin as one group. Detail-only edits leave that group alone.
        for name, value in validated_data.items():
            setattr(instance, name, value)
        if validated_data:
            instance.save(update_fields=validated_data.keys())
        instance.refresh_from_db()
        return instance

    def validate_name(self, value):
        value = value.strip()
        if not value:
            raise serializers.ValidationError("Enter the venue's name.")
        return value

    def validate_description(self, value):
        return value.strip()

    def to_representation(self, instance):
        return {**super().to_representation(instance), "image_url": photo_url(instance)}
