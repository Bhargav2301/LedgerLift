export const LEDGERLIFT_DEVELOPER_EMAIL = "bhargavdvs2001@gmail.com";

export type ComplaintSourceKind = "bank_conversion" | "pdf_document";

export function normalizeAccountEmail(value: string) {
  return value.trim().toLowerCase();
}

export function isDeveloperEmail(value: string) {
  return normalizeAccountEmail(value) === LEDGERLIFT_DEVELOPER_EMAIL;
}

export function complaintReference(id: string, createdAt = new Date()) {
  const date = createdAt.toISOString().slice(0, 10).replaceAll("-", "");
  return `LL-${date}-${id.replaceAll("-", "").slice(0, 8).toUpperCase()}`;
}

export function isComplaintEligible(status: string, extractedCount: number) {
  void extractedCount;
  return status === "Failed" || status === "Needs review";
}

export function safeDiagnosticText(value: unknown, fallback: string) {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  return (text || fallback).slice(0, 500);
}

export function resolvedClientMessage(reference: string) {
  return `${reference} was resolved. Delete the previous conversion and upload the original PDF again to retry.`;
}
