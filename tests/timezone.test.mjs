import assert from "node:assert/strict";
import test from "node:test";

import {
  formatLocalTimestamp,
  parseTimestamp,
  relativeTimestamp,
} from "../app/time.ts";

test("treats timezone-less D1 timestamps as UTC", () => {
  assert.equal(
    parseTimestamp("2026-07-27 15:50:00")?.toISOString(),
    "2026-07-27T15:50:00.000Z",
  );
});

test("preserves timestamps that already declare a timezone", () => {
  assert.equal(
    parseTimestamp("2026-07-27T21:20:00+05:30")?.toISOString(),
    "2026-07-27T15:50:00.000Z",
  );
});

test("shows a fresh D1 conversion as just now instead of five hours ago", () => {
  assert.equal(
    relativeTimestamp(
      "2026-07-27 15:50:00",
      "invalid",
      Date.parse("2026-07-27T15:50:30Z"),
    ),
    "Just now",
  );
});

test("formats the UTC instant as the viewer's India time", () => {
  const displayed = formatLocalTimestamp(
    "2026-07-27 15:50:00",
    "en-IN",
    {
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
      timeZone: "Asia/Kolkata",
    },
  );
  assert.match(displayed, /9:20\s*pm/i);
});
