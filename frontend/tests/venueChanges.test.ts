import assert from "node:assert/strict";
import { test } from "node:test";
import { changedFields } from "../src/venueChanges";

const week = (open: string) => Array.from({ length: 7 }, () => ({ open, close: "02:00" }));
const original = {
  name: "Hall", description: "", address: "1 Main St", city: "College Park", state: "MD",
  zip_code: "20740", cover_fee: "0.00", hours: week("17:00"),
};

test("an edit sends only the fields that changed", () => {
  assert.deepEqual(changedFields({ ...original, hours: week("17:00") }, original), {});
  assert.deepEqual(changedFields({ ...original, description: "New" }, original), { description: "New" });
  assert.deepEqual(changedFields({ ...original, hours: week("18:00") }, original), { hours: week("18:00") });
});

test("clearing hours is a change", () => {
  assert.deepEqual(changedFields({ ...original, hours: null }, original), { hours: null });
});

test("changing one address field sends the whole address", () => {
  assert.deepEqual(changedFields({ ...original, zip_code: "20742" }, original), {
    address: "1 Main St", city: "College Park", state: "MD", zip_code: "20742",
  });
});
