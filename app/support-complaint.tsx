"use client";

import { ChangeEvent, FormEvent, useState } from "react";
import type { ComplaintSourceKind } from "./support-tickets";

type Props = {
  open: boolean;
  sourceKind: ComplaintSourceKind;
  sourceId: string;
  sourceFileName: string;
  sourceBytes?: Uint8Array | null;
  failureStage: string;
  defaultSubject: string;
  onClose: () => void;
  onCreated: (reference: string) => void;
};

function bytesAsFile(bytes: Uint8Array, name: string) {
  const buffer = bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer;
  return new File([buffer], name, { type: "application/pdf" });
}

export default function SupportComplaint(props: Props) {
  if (!props.open) return null;
  return <SupportComplaintDialog {...props} />;
}

function SupportComplaintDialog({
  open,
  sourceKind,
  sourceId,
  sourceFileName,
  sourceBytes,
  failureStage,
  defaultSubject,
  onClose,
  onCreated,
}: Props) {
  const [subject, setSubject] = useState(defaultSubject);
  const [description, setDescription] = useState("");
  const [sourcePdf, setSourcePdf] = useState<File | null>(() =>
    sourceBytes?.length ? bytesAsFile(sourceBytes, sourceFileName) : null,
  );
  const [consent, setConsent] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  void open;

  function chooseFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0] || null;
    event.target.value = "";
    if (
      file &&
      !(
        file.type === "application/pdf" ||
        file.name.toLowerCase().endsWith(".pdf")
      )
    ) {
      setSourcePdf(null);
      setError("Attach a PDF file.");
      return;
    }
    if (file && file.size > 50 * 1024 * 1024) {
      setSourcePdf(null);
      setError("The complaint PDF must be 50 MB or smaller.");
      return;
    }
    setSourcePdf(file);
    setError("");
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!sourcePdf) {
      setError("Attach the exact PDF used for the failed conversion.");
      return;
    }
    if (!consent) {
      setError("Confirm temporary PDF retention before submitting.");
      return;
    }
    setSubmitting(true);
    setError("");
    const form = new FormData();
    form.set("sourceKind", sourceKind);
    form.set("sourceId", sourceId);
    form.set("failureStage", failureStage);
    form.set("subject", subject);
    form.set("description", description);
    form.set("temporaryRetentionConsent", "true");
    form.set("sourcePdf", sourcePdf);
    form.set(
      "clientContext",
      JSON.stringify({
        language: navigator.language,
        platform: navigator.platform,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        viewport: { width: window.innerWidth, height: window.innerHeight },
      }),
    );
    try {
      const response = await fetch("/api/support-tickets", {
        method: "POST",
        body: form,
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (response.status === 409 && payload.reference) {
          onCreated(payload.reference);
          onClose();
          return;
        }
        throw new Error(payload.error || "The complaint could not be submitted");
      }
      try {
        if ("BroadcastChannel" in window) {
          const channel = new BroadcastChannel("ledgerlift-support");
          channel.postMessage({ type: "ticket-created", ticket: payload.ticket });
          channel.close();
        }
        localStorage.setItem(
          "ledgerlift:support-ticket-created",
          JSON.stringify({ reference: payload.ticket.reference, createdAt: Date.now() }),
        );
      } catch {
        // Cross-tab refresh is opportunistic; a submitted complaint remains successful.
      }
      onCreated(payload.ticket.reference);
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The complaint could not be submitted");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !submitting) onClose();
      }}
    >
      <section
        className="support-complaint-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="support-complaint-title"
      >
        <div className="support-complaint-head">
          <div>
            <p className="eyebrow">CONVERSION SUPPORT</p>
            <h2 id="support-complaint-title">Report conversion failure</h2>
          </div>
          <button type="button" onClick={onClose} disabled={submitting} aria-label="Close">
            ×
          </button>
        </div>
        <form onSubmit={submit}>
          <div className="support-file-summary">
            <strong>{sourceFileName}</strong>
            <span>{sourcePdf ? "Original PDF attached" : "Original PDF required"}</span>
          </div>
          <label>
            Issue summary
            <input
              required
              maxLength={140}
              value={subject}
              onChange={(event) => setSubject(event.target.value)}
            />
          </label>
          <label>
            What should the conversion have produced?
            <textarea
              maxLength={3000}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder="Mention missing pages, rows, columns, amounts, or the expected output."
            />
          </label>
          <label className="support-file-picker">
            <span>{sourcePdf ? "Replace attached PDF" : "Attach original PDF"}</span>
            <input type="file" accept="application/pdf,.pdf" onChange={chooseFile} />
          </label>
          <label className="support-retention-consent">
            <input
              type="checkbox"
              checked={consent}
              onChange={(event) => setConsent(event.target.checked)}
            />
            <span>
              <strong>Allow temporary developer access</strong>
              <small>
                LedgerLift will store this PDF in isolated support storage. The PDF copy is
                automatically deleted when the developer resolves the ticket; the diagnostic
                audit record remains.
              </small>
            </span>
          </label>
          <div className="support-diagnostic-note">
            The ticket includes the extraction status, warnings, confidence, page and row counts,
            source fingerprint, runtime version, and the full failed extraction snapshot. Passwords
            are never included.
          </div>
          {error ? <p className="inline-error" role="alert">{error}</p> : null}
          <div className="modal-actions">
            <button type="button" className="ghost" onClick={onClose} disabled={submitting}>
              Cancel
            </button>
            <button className="primary" type="submit" disabled={submitting || !consent}>
              {submitting ? "Sending securely…" : "Raise complaint"}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
