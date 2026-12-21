import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { ApiError, uploadVenue } from "../src/api";
import { newSubmissionId } from "../src/venueDraft.web";

function mockUpload(t: TestContext, implementation: unknown) {
  const original = Object.getOwnPropertyDescriptor(globalThis, "XMLHttpRequest");
  Object.defineProperty(globalThis, "XMLHttpRequest", { configurable: true, value: implementation });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "XMLHttpRequest", original);
    else Reflect.deleteProperty(globalThis, "XMLHttpRequest");
  });
}

test("venue upload preserves multipart fields and reports transfer progress", async (t) => {
  const fields = new FormData();
  fields.set("submission_id", newSubmissionId());
  fields.set("photo", new Blob(["image"], { type: "image/jpeg" }), "venue.jpg");
  const headers: Record<string, string> = {};
  class Upload {
    upload: { onprogress?: (event: object) => void } = {};
    status = 201;
    responseText = '{"id":42}';
    onload?: () => void;
    open() {}
    setRequestHeader(name: string, value: string) { headers[name] = value; }
    send(body: FormData) {
      assert.equal(body, fields);
      this.upload.onprogress?.({ lengthComputable: true, loaded: 5, total: 10 });
      this.onload?.();
    }
  }
  mockUpload(t, Upload);
  const progress: number[] = [];
  const result = await uploadVenue("/venues/", "POST", fields, "test-token", (value) => progress.push(value));
  assert.deepEqual(result, { id: 42 });
  assert.deepEqual(headers, { Authorization: "Token test-token" });
  assert.deepEqual(progress, [50]);
});

test("a lost upload response leaves the same submission available for retry", async (t) => {
  const key = newSubmissionId();
  const fields = new FormData();
  fields.set("submission_id", key);
  let attempts = 0;
  class Upload {
    upload = {};
    status = 503;
    responseText = '{"detail":"Try again.","code":"venue_photo_storage_unavailable"}';
    onload?: () => void;
    onerror?: () => void;
    open() {}
    setRequestHeader() {}
    send(body: FormData) {
      assert.equal(body.get("submission_id"), key);
      if (++attempts === 1) this.onerror?.();
      else this.onload?.();
    }
  }
  mockUpload(t, Upload);
  const attempt = () => uploadVenue("/venues/", "POST", fields, "test-token", () => {});
  await assert.rejects(attempt, /interrupted/);
  await assert.rejects(attempt, (error) =>
    error instanceof ApiError && error.code === "venue_photo_storage_unavailable",
  );
});
