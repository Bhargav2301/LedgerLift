import { hasInvoiceSections } from "./invoice-extractor.ts";
import {
  normalizeGeneralPdfSections,
  type GeneralPdfTable,
} from "./general-pdf-extractor.ts";

export type PdfDocumentFamily =
  | "invoice"
  | "financial-statement"
  | "bank-statement"
  | "tabular"
  | "narrative"
  | "mixed"
  | "ambiguous";

export type PdfExportFormat = "xlsx" | "csv" | "docx" | "txt";

export type PdfDocumentRoute = {
  family: PdfDocumentFamily;
  label: string;
  confidence: number;
  primaryFormat: PdfExportFormat | null;
  alternativeFormats: PdfExportFormat[];
  reason: string;
};

const financialTerms =
  /\b(?:balance sheet|profit\s*(?:&|and)\s*loss|trading account|trial balance|ledger|invoice|gstin|tax invoice|debit|credit|withdrawal|deposit|closing balance)\b/gi;
const narrativeTerms =
  /\b(?:agreement|memorandum|letter|dear\s+(?:sir|madam)|subject|whereas|witnesseth|party|parties|clause|terms and conditions|notice|declaration|undertaking)\b/gi;

function countMatches(value: string, pattern: RegExp) {
  return (value.match(pattern) || []).length;
}

function searchableText(sections: GeneralPdfTable[]) {
  return sections
    .flatMap((section) => [
      section.title,
      ...section.columns,
      ...section.rows.slice(0, 120).flat(),
      section.text || "",
    ])
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

function bankStatementShape(sections: GeneralPdfTable[]) {
  return sections.some((section) => {
    if (section.kind !== "table") return false;
    const headings = section.columns.join(" ").toLowerCase();
    const hasDate = /\bdate\b/.test(headings);
    const hasDescription = /\b(?:narration|description|particulars|details)\b/.test(
      headings,
    );
    const hasDebit = /\b(?:debit|withdrawal|dr)\b/.test(headings);
    const hasCredit = /\b(?:credit|deposit|cr)\b/.test(headings);
    const hasAmountAndDirection =
      /\b(?:transaction )?amount\b/.test(headings) &&
      /\b(?:cr\s*\/?\s*dr|dr\s*\/?\s*cr)\b/.test(headings);
    return (
      hasDate &&
      hasDescription &&
      (hasAmountAndDirection || (hasDebit && hasCredit)) &&
      /\bbalance\b/.test(headings)
    );
  });
}

export function classifyPdfDocument(
  sourceSections: GeneralPdfTable[],
): PdfDocumentRoute {
  const sections = normalizeGeneralPdfSections(sourceSections);
  const tables = sections.filter((section) => section.kind === "table");
  const textSections = sections.filter((section) => section.kind === "text");
  const tableRows = tables.reduce((sum, section) => sum + section.rows.length, 0);
  const tableCells = tables.reduce(
    (sum, section) =>
      sum +
      section.rows.reduce(
        (rowSum, row) => rowSum + row.filter((value) => value.trim()).length,
        0,
      ),
    0,
  );
  const narrativeCharacters = textSections.reduce(
    (sum, section) =>
      sum +
      (section.text || section.rows.map((row) => row[0] || "").join("\n"))
        .length,
    0,
  );
  const text = searchableText(sections);
  const financialCueCount = countMatches(text, financialTerms);
  const narrativeCueCount = countMatches(text, narrativeTerms);

  if (hasInvoiceSections(sections)) {
    return {
      family: "invoice",
      label: "Invoice",
      confidence: 98,
      primaryFormat: "xlsx",
      alternativeFormats: ["csv", "docx", "txt"],
      reason:
        "Invoice header fields, line items, and tax or total sections were detected.",
    };
  }

  if (
    sections.some((section) =>
      section.fallbackReason?.includes(
        "Mirrored financial statement columns",
      ),
    ) ||
    /\b(?:balance sheet|profit\s*(?:&|and)\s*loss|trading account|trial balance)\b/i.test(
      text,
    )
  ) {
    return {
      family: "financial-statement",
      label: "Financial statement",
      confidence: 96,
      primaryFormat: "xlsx",
      alternativeFormats: ["csv", "docx", "txt"],
      reason:
        "Accounting statement headings and year-by-year numeric columns were detected.",
    };
  }

  if (bankStatementShape(sections)) {
    return {
      family: "bank-statement",
      label: "Bank statement",
      confidence: 95,
      primaryFormat: "xlsx",
      alternativeFormats: ["csv", "txt"],
      reason:
        "Transaction dates, descriptions, amounts, and running balances were detected.",
    };
  }

  if (
    narrativeCueCount >= 2 &&
    narrativeCharacters >= Math.max(240, tableCells * 12)
  ) {
    return {
      family: "narrative",
      label: "Narrative document",
      confidence: Math.min(94, 82 + narrativeCueCount * 2),
      primaryFormat: "docx",
      alternativeFormats: ["txt", ...(tableRows ? (["xlsx"] as const) : [])],
      reason:
        "Agreement, letter, or clause-oriented prose dominates the extracted content.",
    };
  }

  if (tableRows >= 2 && tableCells >= 4) {
    return {
      family: financialCueCount ? "tabular" : "tabular",
      label: financialCueCount ? "Accounting table" : "Tabular document",
      confidence: Math.min(92, 76 + Math.min(16, Math.floor(tableRows / 3))),
      primaryFormat: "xlsx",
      alternativeFormats: ["csv", "docx", "txt"],
      reason:
        "Repeated rows and aligned columns make a spreadsheet the most useful editable output.",
    };
  }

  if (narrativeCharacters >= 180 && tableRows <= 2) {
    return {
      family: "narrative",
      label: "Narrative document",
      confidence: 88,
      primaryFormat: "docx",
      alternativeFormats: ["txt"],
      reason:
        "Page-ordered prose dominates and no reliable multi-row table was found.",
    };
  }

  if (tableRows && narrativeCharacters) {
    return {
      family: "mixed",
      label: "Mixed document",
      confidence: 64,
      primaryFormat: null,
      alternativeFormats: ["xlsx", "docx", "txt", "csv"],
      reason:
        "The file contains both prose and tables without one clearly dominant output structure.",
    };
  }

  return {
    family: "ambiguous",
    label: "Unclear document type",
    confidence: 48,
    primaryFormat: null,
    alternativeFormats: ["docx", "txt", "xlsx", "csv"],
    reason:
      "There is not enough reliable structure to choose an output automatically.",
  };
}
