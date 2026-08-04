const SQLITE_UTC_TIMESTAMP =
  /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d+)?$/;

/**
 * D1/SQLite CURRENT_TIMESTAMP values are UTC but omit a timezone designator.
 * Browsers otherwise interpret that shape as local time, shifting relative
 * timestamps by the viewer's UTC offset.
 */
export function parseTimestamp(
  value: string | number | Date | null | undefined,
) {
  if (value instanceof Date) {
    return Number.isFinite(value.getTime()) ? value : null;
  }
  if (typeof value === "number") {
    const date = new Date(value);
    return Number.isFinite(date.getTime()) ? date : null;
  }
  if (!value) return null;

  const trimmed = value.trim();
  const normalized = SQLITE_UTC_TIMESTAMP.test(trimmed)
    ? `${trimmed.replace(" ", "T")}Z`
    : trimmed;
  const date = new Date(normalized);
  return Number.isFinite(date.getTime()) ? date : null;
}

export function relativeTimestamp(
  value: string | null | undefined,
  fallback = "—",
  now = Date.now(),
  locale = "en-GB",
) {
  const date = parseTimestamp(value);
  if (!date) return fallback;

  const minutes = Math.max(0, Math.floor((now - date.getTime()) / 60_000));
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes} min ago`;

  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hr ago`;

  const days = Math.floor(hours / 24);
  return days < 30
    ? `${days} days ago`
    : date.toLocaleDateString(locale);
}

export function formatLocalTimestamp(
  value: string | null | undefined,
  locale: Intl.LocalesArgument,
  options: Intl.DateTimeFormatOptions,
  fallback = "—",
) {
  const date = parseTimestamp(value);
  return date ? date.toLocaleString(locale, options) : fallback;
}
