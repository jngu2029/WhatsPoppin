"""Resolve a US venue's physical street address to a map pin."""
import json
import re
from decimal import Decimal, InvalidOperation
from hashlib import sha256
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from django.conf import settings
from django.core.cache import cache
from rest_framework.exceptions import APIException, ValidationError

from reports.verification import distance_meters

GEOCODIO_URL = "https://api.geocod.io/v2.2/geocode"
ADDRESS_LEVELS = {"rooftop", "point"}
SAME_LOCATION_METERS = 50  # Two sources can give slightly different pins for one building.
COORDINATE_PRECISION = Decimal("0.000001")
NO_MATCH = "We couldn't find this street address. Check the building number, street, city, state, and ZIP code."
ADDRESS_CHECK_TTL = 120


class AddressCheckUnavailable(APIException):
    status_code = 503
    default_detail = "Address verification is unavailable right now. Try saving again later."


def _lookup(params):
    key = settings.GEOCODIO_ADDRESS_VALIDATION_API_KEY
    if not key:
        raise AddressCheckUnavailable("Address verification has not been configured on the server.")

    request = Request(
        f"{GEOCODIO_URL}?{urlencode(params)}",
        headers={"Authorization": f"Bearer {key}", "Accept": "application/json"},
    )
    try:
        with urlopen(request, timeout=5) as response:
            results = json.load(response)["results"]
        if not isinstance(results, list) or not all(isinstance(item, dict) for item in results):
            raise ValueError("Invalid geocoding response")
        return results
    except HTTPError as exc:
        if exc.code == 422:
            raise ValidationError({"address": NO_MATCH}) from exc
        raise AddressCheckUnavailable() from exc
    except (OSError, ValueError, KeyError, TypeError) as exc:
        raise AddressCheckUnavailable() from exc


def _address_errors(result, components, city, state, zip_code):
    errors = {}
    if components.get("city", "").casefold() != city.casefold():
        errors["city"] = "Enter the city that matches the street address."
    if components.get("state_province") != state:
        errors["state"] = "Enter the state that matches the street address."
    if components.get("postal_code") != zip_code[:5]:
        errors["zip_code"] = "Enter the ZIP code that matches the street address."
    elif "-" in zip_code:
        zip4 = result.get("fields", {}).get("zip4", {})
        codes = zip4.get("zip9", [])
        if not zip4.get("exact_match") or not codes or not min(codes) <= zip_code <= max(codes):
            errors["zip_code"] = "We couldn't verify this ZIP+4. Check it or use the five-digit ZIP code."
    return errors


def _coordinates(result):
    try:
        location = result["location"]
        latitude = Decimal(str(location["lat"]))
        longitude = Decimal(str(location["lng"]))
        if not (latitude.is_finite() and longitude.is_finite()
                and abs(latitude) <= 90 and abs(longitude) <= 180):
            raise ValueError("Invalid geocoding coordinates")
        return latitude.quantize(COORDINATE_PRECISION), longitude.quantize(COORDINATE_PRECISION)
    except (KeyError, TypeError, InvalidOperation, ValueError) as exc:
        raise AddressCheckUnavailable() from exc


def geocode_venue_address(address, city, state, zip_code):
    # Reuse a successful check of this exact address when the editor saves it.
    digest = sha256(json.dumps([address, city, state, zip_code]).encode()).hexdigest()
    key = f"venues:address-check:{digest}"
    pin = cache.get(key)
    if pin is None:
        pin = _geocode(address, city, state, zip_code)
        cache.set(key, pin, timeout=ADDRESS_CHECK_TTL)
    return pin


def _geocode(address, city, state, zip_code):
    number = re.match(r"^([0-9][A-Za-z0-9/-]*)\s+\S", address)
    if not number:
        raise ValidationError({"address": "Enter a physical street address with a building number."})

    params = {
        "street": address,
        "city": city,
        "state_province": state,
        "postal_code": zip_code[:5],
        "country": "US",
    }
    if "-" in zip_code:
        params["fields"] = "zip4"

    matches = []
    closest_errors = None
    for result in _lookup(params):
        components = result.get("address_components") or {}
        if (result.get("accuracy_type") not in ADDRESS_LEVELS
                or components.get("country") != "US"
                or str(components.get("number", "")).casefold() != number[1].casefold()):
            continue
        errors = _address_errors(result, components, city, state, zip_code)
        if errors:
            if closest_errors is None or len(errors) < len(closest_errors):
                closest_errors = errors
            continue
        if result.get("accuracy") == 1:
            matches.append((result, _coordinates(result)))

    if not matches:
        raise ValidationError(closest_errors or {"address": NO_MATCH})

    best, pin = max(matches, key=lambda match: match[0]["accuracy_type"] == "rooftop")
    street = best["address_components"].get("formatted_street", "").casefold()
    for candidate, other_pin in matches:
        other_street = candidate["address_components"].get("formatted_street", "").casefold()
        if other_street != street or distance_meters(*pin, *other_pin) > SAME_LOCATION_METERS:
            raise ValidationError({"address": "This address matched multiple locations. Double-check the full street address."})
    return pin
