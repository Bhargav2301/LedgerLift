export type BulkReviewableRow = {
  validation: "Valid" | "Review";
  confidence: number;
  issue?: string;
  reviewedAt?: string;
  reviewedBy?: string;
  reviewMethod?: "edited" | "bulk-accepted";
  reviewNote?: string;
};

export function acceptFlaggedRows<T extends BulkReviewableRow>(
  rows: T[],
  reviewer: string,
  reviewedAt: string,
) {
  let acceptedCount = 0;
  const reviewedRows = rows.map((row) => {
    if (row.validation !== "Review") return row;
    acceptedCount += 1;
    const reviewNote =
      row.issue?.trim() ||
      (row.confidence < 85
        ? `Confidence ${row.confidence}% was below the 85% review threshold`
        : "Reviewer confirmation was requested");
    return {
      ...row,
      validation: "Valid" as const,
      issue: "",
      reviewedAt,
      reviewedBy: reviewer,
      reviewMethod: "bulk-accepted" as const,
      reviewNote,
    };
  });
  return { rows: reviewedRows, acceptedCount };
}
