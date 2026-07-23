export function validExtractedTables(value: unknown) {
  if (!Array.isArray(value) || value.length > 200) return false;

  let rows = 0;
  for (const table of value) {
    if (!table || typeof table !== "object" || Array.isArray(table)) return false;
    const item = table as { columns?: unknown; rows?: unknown };
    if (
      !Array.isArray(item.columns) ||
      item.columns.length > 50 ||
      !item.columns.every((cell) => typeof cell === "string") ||
      !Array.isArray(item.rows)
    ) {
      return false;
    }
    for (const row of item.rows) {
      if (
        !Array.isArray(row) ||
        row.length > 50 ||
        !row.every((cell) => typeof cell === "string")
      ) {
        return false;
      }
    }
    rows += item.rows.length;
    if (rows > 20_000) return false;
  }
  return true;
}
