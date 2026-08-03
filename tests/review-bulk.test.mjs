import assert from "node:assert/strict";
import test from "node:test";
import { acceptFlaggedRows } from "../app/review-bulk.ts";

test("bulk review accepts only flagged rows and preserves their extraction evidence", () => {
  const reviewedAt = "2026-07-28T12:00:00.000Z";
  const valid = {
    id: "valid",
    validation: "Valid",
    confidence: 98,
    issue: "",
  };
  const flagged = {
    id: "flagged",
    validation: "Review",
    confidence: 81,
    issue: "Running balance mismatch",
  };
  const result = acceptFlaggedRows([valid, flagged], "reviewer@example.com", reviewedAt);

  assert.equal(result.acceptedCount, 1);
  assert.equal(result.rows[0], valid);
  assert.deepEqual(result.rows[1], {
    ...flagged,
    validation: "Valid",
    issue: "",
    reviewedAt,
    reviewedBy: "reviewer@example.com",
    reviewMethod: "bulk-accepted",
    reviewNote: "Running balance mismatch",
  });
  assert.equal(result.rows[1].confidence, 81);
});

test("bulk review records the low-confidence reason when no parser issue exists", () => {
  const result = acceptFlaggedRows(
    [{ validation: "Review", confidence: 73 }],
    "reviewer@example.com",
    "2026-07-28T12:00:00.000Z",
  );
  assert.equal(result.rows[0].reviewNote, "Confidence 73% was below the 85% review threshold");
});
