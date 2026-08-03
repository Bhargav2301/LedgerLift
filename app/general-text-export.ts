import { strToU8 } from "fflate";
import {
  normalizeGeneralPdfSections,
  type GeneralPdfTable,
} from "./general-pdf-extractor.ts";
import { materializeGeneralPdfSections } from "./general-formulas.ts";

export function buildGeneralPdfText(tables: GeneralPdfTable[]) {
  const sections = materializeGeneralPdfSections(
    normalizeGeneralPdfSections(tables),
  );
  const text = sections
    .map((section) => {
      if (section.kind === "text") {
        return (
          section.text ||
          section.rows.map((row) => row[0] || "").join("\n")
        ).trim();
      }
      return [section.columns, ...section.rows]
        .map((row) => row.join("\t").trimEnd())
        .join("\n")
        .trim();
    })
    .filter(Boolean)
    .join("\n\n");
  return strToU8(`\uFEFF${text}`);
}
