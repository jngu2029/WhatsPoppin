import assert from "node:assert/strict";
import { test } from "node:test";
import { createProfileResource } from "../src/profileCache";

test("reopening You shares a pending request and reuses fresh results", async (t) => {
  let now = 1_000;
  t.mock.method(Date, "now", () => now);
  let requests = 0;
  const resource = createProfileResource(async () => ++requests, 30_000);

  const first = resource.refresh();
  assert.equal(resource.refresh(), first);
  await first;
  now += 29_999;
  await resource.refresh();
  assert.equal(requests, 1);
  assert.deepEqual(resource.getSnapshot(), { data: 1, failed: false });
  assert.equal(resource.refreshDelay(), 1);

  now += 1;
  await resource.refresh();
  assert.equal(resource.getSnapshot().data, 2);
});

test("a failed refresh keeps the last result and waits before retrying", async (t) => {
  let now = 1_000;
  t.mock.method(Date, "now", () => now);
  let fail = false;
  let requests = 0;
  const resource = createProfileResource(async () => {
    requests++;
    if (fail) throw new Error("offline");
    return { reports: [], total: 0 };
  }, 30_000);

  await resource.refresh();
  fail = true;
  now += 30_000;
  await resource.refresh();
  await resource.refresh();
  assert.equal(requests, 2);
  assert.deepEqual(resource.getSnapshot(), { data: { reports: [], total: 0 }, failed: true });

  fail = false;
  now += 30_000;
  await resource.refresh();
  assert.equal(requests, 3);
  assert.equal(resource.getSnapshot().failed, false);
});

test("a refresh after submission wins over a history request started before submission", async () => {
  const beforeSubmission = Promise.withResolvers<number>();
  let requests = 0;
  const resource = createProfileResource(
    () => ++requests === 1 ? beforeSubmission.promise : Promise.resolve(2),
    30_000,
  );

  const oldRequest = resource.refresh();
  await resource.refresh(true);
  beforeSubmission.resolve(1);
  await oldRequest;
  assert.equal(resource.getSnapshot().data, 2);
});

test("a new session cannot see results from the previous session", async () => {
  const oldRole = Promise.withResolvers<string>();
  const firstSession = createProfileResource(() => oldRole.promise, 60_000);
  const oldRequest = firstSession.refresh();
  const newSession = createProfileResource(async () => null, 60_000);
  await newSession.refresh();
  oldRole.resolve("Admin");
  await oldRequest;
  assert.deepEqual(newSession.getSnapshot(), { data: null, failed: false });
});
