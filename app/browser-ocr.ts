"use client";

import type {
  OcrPageProcessor,
  OcrPageProgress,
  OcrPageResult,
  OcrTextChunk,
} from "./ocr-types";

type PdfPageLike = {
  getViewport(options: { scale: number }): { width: number; height: number };
  render(options: {
    canvas: HTMLCanvasElement;
    canvasContext: CanvasRenderingContext2D;
    viewport: unknown;
    background?: string;
  }): { promise: Promise<unknown> };
};

type OcrSession = {
  engine: OcrPageResult["engine"];
  processPage: OcrPageProcessor;
  close(): Promise<void>;
};
type OcrSessionOptions = {
  documentType?: "bank-statement" | "general-document";
};

const MAX_IMAGE_SIDE = 3200;

function confidence(value: unknown) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(0, Math.min(100, parsed)) : 0;
}

function flattenTesseractWords(
  blocks: Array<{
    paragraphs?: Array<{
      lines?: Array<{
        words?: Array<{
          text?: string;
          confidence?: number;
          bbox?: { x0: number; y0: number; x1: number; y1: number };
        }>;
      }>;
    }>;
  }>,
  imageHeight: number,
) {
  const chunks: OcrTextChunk[] = [];
  for (const block of blocks || []) {
    for (const paragraph of block.paragraphs || []) {
      for (const line of paragraph.lines || []) {
        for (const word of line.words || []) {
          const value = String(word.text || "").replace(/\s+/g, " ").trim();
          const box = word.bbox;
          const score = confidence(word.confidence);
          if (!value || !box || score < 12) continue;
          chunks.push({
            text: value,
            x: box.x0,
            y: Math.max(0, imageHeight - box.y1),
            width: Math.max(1, box.x1 - box.x0),
            height: Math.max(1, box.y1 - box.y0),
            confidence: score,
          });
        }
      }
    }
  }
  return chunks;
}

async function renderForOcr(page: PdfPageLike) {
  const natural = page.getViewport({ scale: 1 });
  const scale = Math.min(3, MAX_IMAGE_SIDE / Math.max(natural.width, natural.height));
  const viewport = page.getViewport({ scale: Math.max(1.8, scale) });
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(viewport.width));
  canvas.height = Math.max(1, Math.round(viewport.height));
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("This browser cannot prepare the scanned page for OCR");
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({
    canvas,
    canvasContext: context,
    viewport,
    background: "#ffffff",
  }).promise;
  return canvas;
}

async function canvasBase64(canvas: HTMLCanvasElement) {
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/jpeg", 0.92),
  );
  if (!blob) throw new Error("The scanned page could not be encoded for OCR");
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}

async function paddleAvailable() {
  try {
    const response = await fetch("/api/ocr", { cache: "no-store" });
    if (!response.ok) return false;
    const payload = (await response.json()) as { configured?: boolean };
    return Boolean(payload.configured);
  } catch {
    return false;
  }
}

async function createPaddleSession(
  onProgress?: (value: OcrPageProgress) => void,
): Promise<OcrSession> {
  return {
    engine: "PaddleOCR PP-StructureV3",
    async processPage(pageValue, pageNumber) {
      const page = pageValue as PdfPageLike;
      onProgress?.({
        page: pageNumber,
        status: "Preparing scanned page",
        progress: 0.08,
        engine: "PaddleOCR PP-StructureV3",
      });
      const canvas = await renderForOcr(page);
      onProgress?.({
        page: pageNumber,
        status: "Recognizing text and tables",
        progress: 0.22,
        engine: "PaddleOCR PP-StructureV3",
      });
      const response = await fetch("/api/ocr", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          page: pageNumber,
          imageBase64: await canvasBase64(canvas),
        }),
      });
      const payload = (await response.json()) as OcrPageResult & { error?: string };
      if (!response.ok) throw new Error(payload.error || "PaddleOCR could not process this page");
      onProgress?.({
        page: pageNumber,
        status: "OCR complete",
        progress: 1,
        engine: "PaddleOCR PP-StructureV3",
      });
      return payload;
    },
    async close() {},
  };
}

async function createTesseractSession(
  onProgress?: (value: OcrPageProgress) => void,
  options: OcrSessionOptions = {},
): Promise<OcrSession> {
  const Tesseract = await import("tesseract.js");
  let currentPage = 1;
  const worker = await Tesseract.createWorker(
    "eng",
    Tesseract.OEM.LSTM_ONLY,
    {
      logger(message) {
        onProgress?.({
          page: currentPage,
          status: message.status || "Recognizing scanned page",
          progress: Math.max(0, Math.min(1, Number(message.progress) || 0)),
          engine: "Tesseract.js",
        });
      },
    },
  );
  await worker.setParameters({
    tessedit_pageseg_mode:
      options.documentType === "bank-statement"
        ? Tesseract.PSM.SINGLE_COLUMN
        : Tesseract.PSM.AUTO,
    preserve_interword_spaces: "1",
    user_defined_dpi: "216",
  });
  return {
    engine: "Tesseract.js",
    async processPage(pageValue, pageNumber) {
      currentPage = pageNumber;
      const canvas = await renderForOcr(pageValue as PdfPageLike);
      const result = await worker.recognize(
        canvas,
        { rotateAuto: true },
        { text: true, blocks: true },
      );
      const chunks = flattenTesseractWords(
        (result.data.blocks || []) as Parameters<typeof flattenTesseractWords>[0],
        canvas.height,
      );
      const average = chunks.length
        ? chunks.reduce((sum, item) => sum + item.confidence, 0) / chunks.length
        : 0;
      return {
        page: pageNumber,
        width: canvas.width,
        height: canvas.height,
        confidence: average,
        engine: "Tesseract.js",
        chunks,
        tableHtml: [],
        warnings: chunks.length
          ? ["Browser-local fallback used; verify low-confidence rows before export"]
          : ["Browser OCR returned no recognized text regions for this page"],
      };
    },
    async close() {
      await worker.terminate();
    },
  };
}

export async function createOcrSession(
  onProgress?: (value: OcrPageProgress) => void,
  options: OcrSessionOptions = {},
): Promise<OcrSession> {
  if (await paddleAvailable()) return createPaddleSession(onProgress);
  return createTesseractSession(onProgress, options);
}
