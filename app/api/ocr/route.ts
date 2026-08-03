import { memberSession } from "../member-session";
import {
  enforceRateLimit,
  operationalLog,
  rejectOversizedRequest,
} from "../../production-controls";
import { normalizePaddleLayoutResponse } from "../../ocr-types";

const MAX_REQUEST_BYTES = 14_000_000;
const MAX_IMAGE_BASE64 = 12_000_000;

async function configuration() {
  const { env } = await import("cloudflare:workers");
  return {
    baseUrl: String(env.PADDLEOCR_BASE_URL || "").trim().replace(/\/+$/, ""),
    token: String(env.PADDLEOCR_AUTH_TOKEN || "").trim(),
  };
}

export async function GET() {
  const session = await memberSession();
  if ("error" in session) return session.error;
  const config = await configuration();
  const configured = Boolean(config.baseUrl && config.token);
  return Response.json({
    configured,
    engine: configured ? "PaddleOCR PP-StructureV3" : "Tesseract.js browser fallback",
    retention: "none",
  });
}

export async function POST(request: Request) {
  const session = await memberSession();
  if ("error" in session) return session.error;
  const oversized = rejectOversizedRequest(request, MAX_REQUEST_BYTES);
  if (oversized) return oversized;
  const rate = await enforceRateLimit(
    request,
    "ocr.page",
    session.member.id,
    120,
    600,
  );
  if (rate instanceof Response) return rate;
  const config = await configuration();
  if (!config.baseUrl || !config.token) {
    return Response.json(
      { error: "The managed PaddleOCR service is not securely configured" },
      { status: 503 },
    );
  }
  const payload = (await request.json()) as {
    imageBase64?: string;
    page?: number;
  };
  const imageBase64 = String(payload.imageBase64 || "");
  const page = Math.max(1, Math.floor(Number(payload.page) || 1));
  if (!imageBase64 || imageBase64.length > MAX_IMAGE_BASE64) {
    return Response.json(
      { error: "The OCR page image is missing or exceeds the permitted size" },
      { status: 400 },
    );
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 120_000);
  const startedAt = Date.now();
  try {
    const response = await fetch(`${config.baseUrl}/layout-parsing`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${config.token}`,
      },
      body: JSON.stringify({
        file: imageBase64,
        fileType: 1,
        useDocOrientationClassify: true,
        useDocUnwarping: true,
        useTextlineOrientation: true,
        useTableRecognition: true,
        useFormulaRecognition: false,
        useChartRecognition: false,
        formatBlockContent: true,
        returnMarkdownImages: false,
        visualize: false,
      }),
      signal: controller.signal,
    });
    const upstream = await response.json().catch(() => ({}));
    if (!response.ok) {
      operationalLog("ocr.upstream_failed", "warn", {
        actor: session.member.email,
        page,
        status: response.status,
        durationMs: Date.now() - startedAt,
      });
      return Response.json(
        { error: "PaddleOCR could not process this page" },
        { status: 502 },
      );
    }
    const normalized = normalizePaddleLayoutResponse(upstream, page);
    operationalLog("ocr.page_completed", "info", {
      actor: session.member.email,
      workspaceId: session.member.workspaceId,
      page,
      regions: normalized.chunks.length,
      confidence: normalized.confidence,
      durationMs: Date.now() - startedAt,
      engine: normalized.engine,
    });
    return Response.json(normalized);
  } catch (error) {
    const timedOut = error instanceof Error && error.name === "AbortError";
    operationalLog("ocr.request_failed", "error", {
      actor: session.member.email,
      page,
      timedOut,
      durationMs: Date.now() - startedAt,
    });
    return Response.json(
      { error: timedOut ? "PaddleOCR timed out on this page" : "PaddleOCR is unavailable" },
      { status: timedOut ? 504 : 502 },
    );
  } finally {
    clearTimeout(timeout);
  }
}
