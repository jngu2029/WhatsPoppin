"""Weekly opening hours for a venue.

Stored as a list of seven entries, Monday first (matching Python's
date.weekday()). Each entry is either None for a closed day or
{"open": "HH:MM", "close": "HH:MM"} in 24-hour time. A closing time at or
before the opening time means the venue closes after midnight, so
{"open": "17:00", "close": "02:00"} is 5 pm to 2 am the next morning.
The whole value is None when the hours aren't known.
"""
import re

from django.core.exceptions import ValidationError

DAYS = ("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday")
TIME = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")


def validate_hours(value):
    if value is None:
        return
    if not isinstance(value, list) or len(value) != len(DAYS):
        raise ValidationError("Hours must list all seven days, Monday first.")
    for day, entry in zip(DAYS, value):
        if entry is None:
            continue
        if not isinstance(entry, dict) or set(entry) != {"open", "close"}:
            raise ValidationError(f"{day}: give an opening and closing time, or mark it closed.")
        opens, closes = entry["open"], entry["close"]
        for label, time in (("opening", opens), ("closing", closes)):
            if not isinstance(time, str) or not TIME.match(time):
                raise ValidationError(f"{day}: the {label} time must look like 17:00.")
        if opens == closes:
            raise ValidationError(f"{day}: the opening and closing times can't be the same.")
