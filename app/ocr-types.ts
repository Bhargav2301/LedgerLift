export type OcrTextChunk = {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
  confidence: number;
};

export type OcrPageResult = {
  page: number;
  width: number;
  height: number;
  confidence: number;
  engine: "PaddleOCR PP-StructureV3" | "Tesseract.js";
  chunks: OcrTextChunk[];
  tableHtml: string[];
  warnings: string[];
};

export type OcrPageProgress = {
  page: number;
  status: string;
  progress: number;
  engine: OcrPageResult["engine"];
};

export type OcrPageProcessor = (
  page: unknown,
  pageNumber: number,
) => Promise<OcrPageResult>;

export function normalizeOcrPageCoordinates(
  result: OcrPageResult,
  pageWidth: number,
  pageHeight: number,
): OcrPageResult {
  const width = Math.max(1, Number(result.width) || pageWidth || 1);
  const height = Math.max(1, Number(result.height) || pageHeight || 1);
  const targetWidth = Math.max(1, Number(pageWidth) || width);
  const targetHeight = Math.max(1, Number(pageHeight) || height);
  const scaleX = targetWidth / width;
  const scaleY = targetHeight / height;
  return {
    ...result,
    width: targetWidth,
    height: targetHeight,
    chunks: result.chunks.map((item) => ({
      ...item,
      x: item.x * scaleX,
      y: item.y * scaleY,
      width: item.width * scaleX,
      height: item.height * scaleY,
    })),
  };
}

type JsonRecord = Record<string, unknown>;

const record = (value: unknown): JsonRecord =>
  value && typeof value === "object" ? (value as JsonRecord) : {};
const array = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const number = (value: unknown, fallback = 0) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};
const text = (value: unknown) => String(value ?? "").replace(/\s+/g, " ").trim();

function bounds(value: unknown) {
  const points = array(value);
  if (points.length === 4 && points.every((item) => Number.isFinite(Number(item)))) {
    const [x0, y0, x1, y1] = points.map(Number);
    return { x0, y0, x1, y1 };
  }
  const coordinates = points
    .map((item) => array(item))
    .filter((item) => item.length >= 2)
    .map((item) => [number(item[0]), number(item[1])]);
  if (!coordinates.length) return null;
  const xs = coordinates.map((item) => item[0]);
  const ys = coordinates.map((item) => item[1]);
  return {
    x0: Math.min(...xs),
    y0: Math.min(...ys),
    x1: Math.max(...xs),
    y1: Math.max(...ys),
  };
}

function pageResult(payload: unknown) {
  const root = record(payload);
  const result = record(root.result);
  const pages = array(result.layoutParsingResults ?? result.layout_parsing_results);
  return record(pages[0]);
}

export function normalizePaddleLayoutResponse(
  payload: unknown,
  page: number,
): OcrPageResult {
  const result = record(record(payload).result);
  const parsedPage = pageResult(payload);
  const pruned = record(parsedPage.prunedResult ?? parsedPage.pruned_result);
  const overall = record(pruned.overall_ocr_res ?? pruned.overallOcrRes);
  const recognizedTexts = array(overall.rec_texts ?? overall.recTexts).map(text);
  const scores = array(overall.rec_scores ?? overall.recScores).map((item) =>
    number(item),
  );
  const boxes = array(
    overall.rec_boxes ??
      overall.recBoxes ??
      overall.rec_polys ??
      overall.recPolys ??
      overall.dt_polys ??
      overall.dtPolys,
  );
  const width = Math.max(1, number(pruned.width, number(record(result.dataInfo).width, 1)));
  const height = Math.max(
    1,
    number(pruned.height, number(record(result.dataInfo).height, 1)),
  );
  const chunks: OcrTextChunk[] = [];
  for (let index = 0; index < recognizedTexts.length; index++) {
    const value = recognizedTexts[index];
    const box = bounds(boxes[index]);
    if (!value || !box) continue;
    const confidence = Math.max(
      0,
      Math.min(100, scores[index] <= 1 ? scores[index] * 100 : scores[index]),
    );
    chunks.push({
      text: value,
      x: box.x0,
      y: Math.max(0, height - box.y1),
      width: Math.max(1, box.x1 - box.x0),
      height: Math.max(1, box.y1 - box.y0),
      confidence,
    });
  }
  const tables = array(pruned.table_res_list ?? pruned.tableResList)
    .map((item) => text(record(item).pred_html ?? record(item).predHtml))
    .filter(Boolean);
  const confidence = chunks.length
    ? chunks.reduce((sum, item) => sum + item.confidence, 0) / chunks.length
    : 0;
  return {
    page,
    width,
    height,
    confidence,
    engine: "PaddleOCR PP-StructureV3",
    chunks,
    tableHtml: tables,
    warnings: chunks.length
      ? []
      : ["PaddleOCR returned no recognized text regions for this page"],
  };
}
