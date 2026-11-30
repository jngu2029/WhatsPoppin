import { test } from "node:test";
import assert from "node:assert/strict";
import { formatTime, hoursLabel, parseTime, WeeklyHours } from "../src/hours";

const late = { open: "17:00", close: "02:00" };
// Closed Monday, 5 pm to 2 am Tuesday through Saturday, noon to 10 pm Sunday.
const week: WeeklyHours = [null, late, late, late, late, late, { open: "12:00", close: "22:00" }];
// 2026-11-30 is a Monday.
const at = (day: number, time: string) => {
  const [h, m] = time.split(":").map(Number);
  return new Date(2026, 10, 30 + day, h, m);
};

test("formats and reads times", () => {
  assert.equal(formatTime("17:00"), "5 pm");
  assert.equal(formatTime("17:30"), "5:30 pm");
  assert.equal(formatTime("00:00"), "midnight");
  assert.equal(formatTime("12:00"), "noon");
  assert.equal(formatTime("00:30"), "12:30 am");
  assert.equal(parseTime("5pm"), "17:00");
  assert.equal(parseTime("5:30 PM"), "17:30");
  assert.equal(parseTime("12 am"), "00:00");
  assert.equal(parseTime("12pm"), "12:00");
  assert.equal(parseTime("2 a.m."), "02:00");
  assert.equal(parseTime("1730"), "17:30");
  assert.equal(parseTime("17:00"), "17:00");
  assert.equal(parseTime("midnight"), "00:00");
  assert.equal(parseTime("13 pm"), null);
  assert.equal(parseTime("25:00"), null);
  assert.equal(parseTime("later"), null);
});

test("works out today's hours line", () => {
  assert.equal(hoursLabel(null), "Hours not listed");
  // Monday is closed; Tuesday opens at 5 pm.
  assert.equal(hoursLabel(week, at(0, "20:00")), "Closed now · opens tomorrow at 5 pm");
  assert.equal(hoursLabel(week, at(1, "15:00")), "Opens at 5 pm");
  assert.equal(hoursLabel(week, at(1, "23:00")), "Open until 2 am");
  // Still open after midnight from Tuesday night.
  assert.equal(hoursLabel(week, at(2, "01:30")), "Open until 2 am");
  assert.equal(hoursLabel(week, at(2, "03:00")), "Opens at 5 pm");
  // Sunday closes at 10 pm, and Monday is closed.
  assert.equal(hoursLabel(week, at(6, "22:30")), "Closed now · opens Tue at 5 pm");
  // Saturday night runs into Sunday morning.
  assert.equal(hoursLabel(week, at(6, "01:00")), "Open until 2 am");
  assert.equal(hoursLabel(Array(7).fill(null), at(0, "12:00")), "Closed");
  assert.equal(
    hoursLabel(Array(7).fill({ open: "16:00", close: "00:00" }), at(3, "23:00")),
    "Open until midnight",
  );
});
