"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import NotificationsMenu from "../notifications-menu";
import { relativeTimestamp } from "../time";

type TicketStatus = "open" | "in_progress" | "resolved";
type TicketRow = {
  id: string;
  reference: string;
  workspaceName: string;
  reporterEmail: string;
  sourceKind: "bank_conversion" | "pdf_document";
  sourceFileName: string;
  sourceSize: number;
  failureStage: string;
  subject: string;
  description: string;
  status: TicketStatus;
  priority: "normal" | "high";
  diagnosticSummary: Record<string, unknown>;
  sourceAvailable: boolean;
  sourceDeletedAt: string | null;
  developerNote: string;
  resolutionNote: string;
  resolvedBy: string;
  resolvedAt: string | null;
  createdAt: string;
  updatedAt: string;
};
type TicketDetail = TicketRow & {
  workspaceId: string;
  sourceFingerprint: string;
};

function initials(value: string) {
  return value.split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
}
function formatSize(bytes: number) {
  if (!bytes) return "Unknown size";
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export default function DeveloperTicketsClient({
  currentUser,
}: {
  currentUser: { name: string; email: string; workspaceName: string };
}) {
  const [tickets, setTickets] = useState<TicketRow[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [detail, setDetail] = useState<TicketDetail | null>(null);
  const [diagnostics, setDiagnostics] = useState<unknown>(null);
  const [filter, setFilter] = useState<"active" | "resolved" | "all">("active");
  const [query, setQuery] = useState("");
  const [developerNote, setDeveloperNote] = useState("");
  const [resolutionNote, setResolutionNote] = useState("");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return tickets.filter((ticket) => {
      const statusMatch =
        filter === "all" ||
        (filter === "resolved" ? ticket.status === "resolved" : ticket.status !== "resolved");
      const text = `${ticket.reference} ${ticket.workspaceName} ${ticket.reporterEmail} ${ticket.sourceFileName} ${ticket.subject}`.toLowerCase();
      return statusMatch && (!needle || text.includes(needle));
    });
  }, [filter, query, tickets]);
  const openCount = tickets.filter((ticket) => ticket.status === "open").length;
  const investigatingCount = tickets.filter((ticket) => ticket.status === "in_progress").length;
  const resolvedCount = tickets.filter((ticket) => ticket.status === "resolved").length;

  async function refresh(preferredId?: string) {
    const response = await fetch("/api/developer/tickets", { cache: "no-store" });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || "Could not load support tickets");
    setTickets(payload.tickets || []);
    const nextId = preferredId || selectedId || payload.tickets?.[0]?.id || "";
    setSelectedId(nextId);
    if (nextId) await loadDetail(nextId);
  }

  async function loadDetail(id: string) {
    setSelectedId(id);
    setError("");
    const response = await fetch(`/api/developer/tickets?id=${encodeURIComponent(id)}`, {
      cache: "no-store",
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || "Could not load ticket details");
    setDetail(payload.ticket);
    setDiagnostics(payload.diagnostics);
    setDeveloperNote(payload.ticket.developerNote || "");
    setResolutionNote(payload.ticket.resolutionNote || "");
  }

  useEffect(() => {
    let active = true;
    fetch("/api/developer/tickets", { cache: "no-store" })
      .then(async (response) => ({ response, payload: await response.json() }))
      .then(async ({ response, payload }) => {
        if (!response.ok) throw new Error(payload.error || "Could not load support tickets");
        if (!active) return;
        const rows = payload.tickets || [];
        setTickets(rows);
        const firstId = rows[0]?.id || "";
        setSelectedId(firstId);
        if (!firstId) return;
        const detailResponse = await fetch(`/api/developer/tickets?id=${encodeURIComponent(firstId)}`, { cache: "no-store" });
        const detailPayload = await detailResponse.json();
        if (!detailResponse.ok) throw new Error(detailPayload.error || "Could not load ticket details");
        if (!active) return;
        setDetail(detailPayload.ticket);
        setDiagnostics(detailPayload.diagnostics);
        setDeveloperNote(detailPayload.ticket.developerNote || "");
        setResolutionNote(detailPayload.ticket.resolutionNote || "");
      })
      .catch((reason) => {
        if (active) setError(reason instanceof Error ? reason.message : "Could not load support tickets");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    const refreshList = async () => {
      const response = await fetch("/api/developer/tickets", { cache: "no-store" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Could not refresh support tickets");
      if (active) setTickets(payload.tickets || []);
    };
    const refreshQuietly = () => void refreshList().catch(() => undefined);
    const timer = window.setInterval(refreshQuietly, 15_000);
    const channel = "BroadcastChannel" in window ? new BroadcastChannel("ledgerlift-support") : null;
    channel?.addEventListener("message", refreshQuietly);
    const storage = (event: StorageEvent) => {
      if (event.key === "ledgerlift:support-ticket-created") refreshQuietly();
    };
    window.addEventListener("storage", storage);
    return () => {
      active = false;
      window.clearInterval(timer);
      channel?.close();
      window.removeEventListener("storage", storage);
    };
  }, []);

  async function refreshNow() {
    setRefreshing(true);
    setError("");
    try {
      await refresh(selectedId);
      setNotice("Complaint list refreshed");
      window.setTimeout(() => setNotice(""), 2200);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not refresh support tickets");
    } finally {
      setRefreshing(false);
    }
  }

  async function updateTicket(status: "in_progress" | "resolved") {
    if (!detail) return;
    setSaving(status);
    setError("");
    try {
      const response = await fetch("/api/developer/tickets", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          id: detail.id,
          status,
          developerNote,
          resolutionNote,
        }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Ticket update failed");
      setNotice(
        status === "resolved"
          ? "Ticket resolved, client notified, and temporary PDF deleted"
          : "Ticket marked as investigating",
      );
      window.setTimeout(() => setNotice(""), 4200);
      await refresh(detail.id);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Ticket update failed");
    } finally {
      setSaving("");
    }
  }

  return (
    <div className="app-shell developer-shell">
      <aside className="sidebar">
        <div className="brand"><span className="brand-mark">LL</span><span>LedgerLift</span></div>
        <nav aria-label="Developer navigation">
          <Link data-guide-nav="workspace" className="nav-item" href="/">Bank statements</Link>
          <Link data-guide-nav="pdf-extract" className="nav-item" href="/pdf-tools">PDF tools</Link>
          <span data-guide-nav="developer" className="nav-item active">Developer tickets</span>
          <Link data-guide-nav="operations" className="nav-item" href="/admin/operations">Operations</Link>
        </nav>
        <div className="sidebar-note">
          <div>
            <strong>Privileged support mode</strong>
            <span>PDF access is audited and ends when its ticket is resolved.</span>
          </div>
        </div>
        <div className="firm-switch">
          <span className="avatar">{initials(currentUser.workspaceName)}</span>
          <span><strong>{currentUser.workspaceName}</strong><small>Developer account</small></span>
        </div>
      </aside>
      <main className="main">
        <header className="topbar">
          <div className="crumb">Developer / <strong>Conversion complaints</strong></div>
          <div className="top-actions">
            <NotificationsMenu />
            <span className="user-email">{currentUser.email}</span>
            <span className="avatar light">{initials(currentUser.name)}</span>
          </div>
        </header>
        <section className="content developer-content">
          <div data-guide-target="developer-heading" className="page-heading">
            <div>
              <p className="eyebrow">PRIVILEGED SUPPORT WORKSPACE</p>
              <h1>Conversion complaints</h1>
              <p>Inspect failed extraction snapshots, reproduce with the temporary source PDF, and notify the client after resolution.</p>
            </div>
            <button className="secondary" disabled={refreshing} onClick={() => void refreshNow()}>
              {refreshing ? "Refreshing…" : "Refresh complaints"}
            </button>
          </div>
          <div className="developer-metrics">
            <article className="card"><span>New complaints</span><strong>{openCount}</strong><small>Waiting for investigation</small></article>
            <article className="card"><span>Investigating</span><strong>{investigatingCount}</strong><small>Developer work in progress</small></article>
            <article className="card"><span>Resolved</span><strong>{resolvedCount}</strong><small>Source PDFs deleted</small></article>
          </div>
          {error ? <div className="settings-alert error" role="alert">{error}<button onClick={() => setError("")}>×</button></div> : null}
          <div data-guide-target="developer-directory" className="developer-workbench">
            <section className="developer-ticket-list card">
              <header>
                <div className="search">
                  <input aria-label="Search complaints" placeholder="Search ticket, client, or file" value={query} onChange={(event) => setQuery(event.target.value)} />
                </div>
                <select value={filter} onChange={(event) => setFilter(event.target.value as typeof filter)}>
                  <option value="active">Open & investigating</option>
                  <option value="resolved">Resolved</option>
                  <option value="all">All tickets</option>
                </select>
              </header>
              <div>
                {filtered.map((ticket) => (
                  <button className={selectedId === ticket.id ? "active" : ""} key={ticket.id} onClick={() => void loadDetail(ticket.id).catch((reason) => setError(reason.message))}>
                    <span><strong>{ticket.reference}</strong><em className={`ticket-status ${ticket.status}`}>{ticket.status.replace("_", " ")}</em></span>
                    <b>{ticket.subject}</b>
                    <small>{ticket.workspaceName} · {ticket.reporterEmail}</small>
                    <small>{ticket.sourceFileName} · {relativeTimestamp(ticket.createdAt,ticket.createdAt)}</small>
                  </button>
                ))}
                {!loading && !filtered.length ? <p>No complaints match this view.</p> : null}
                {loading ? <p>Loading support complaints…</p> : null}
              </div>
            </section>
            <section className="developer-ticket-detail card">
              {detail ? (
                <>
                  <header>
                    <div>
                      <p className="eyebrow">{detail.reference}</p>
                      <h2>{detail.subject}</h2>
                      <span>{detail.workspaceName} · {detail.reporterEmail}</span>
                    </div>
                    <em className={`ticket-status ${detail.status}`}>{detail.status.replace("_", " ")}</em>
                  </header>
                  <div className="ticket-detail-grid">
                    <span><small>Source</small><strong>{detail.sourceKind === "bank_conversion" ? "Bank statement" : "PDF Tools"}</strong></span>
                    <span><small>Failure stage</small><strong>{detail.failureStage}</strong></span>
                    <span><small>File</small><strong>{detail.sourceFileName}</strong></span>
                    <span><small>Temporary PDF</small><strong>{detail.sourceAvailable ? formatSize(detail.sourceSize) : "Deleted on resolution"}</strong></span>
                  </div>
                  <section className="ticket-client-description">
                    <strong>Client description</strong>
                    <p>{detail.description || "No additional client description was supplied."}</p>
                  </section>
                  <section className="ticket-diagnostic-summary">
                    <header><strong>Conversion diagnostics</strong><div>
                      <a className="secondary compact" href={`/api/developer/tickets?id=${encodeURIComponent(detail.id)}&download=diagnostics`}>Download JSON</a>
                      {detail.sourceAvailable ? <a className="primary compact" target="_blank" rel="noreferrer" href={`/api/developer/tickets/source?id=${encodeURIComponent(detail.id)}`}>Open temporary PDF</a> : null}
                    </div></header>
                    <dl>{Object.entries(detail.diagnosticSummary || {}).map(([key, value]) => <div key={key}><dt>{key.replace(/([A-Z])/g, " $1")}</dt><dd>{Array.isArray(value) ? value.join(" · ") || "—" : String(value ?? "—")}</dd></div>)}</dl>
                    <details>
                      <summary>View complete captured extraction</summary>
                      <pre>{JSON.stringify(diagnostics, null, 2)}</pre>
                    </details>
                  </section>
                  <form className="ticket-resolution-form" onSubmit={(event) => {event.preventDefault();void updateTicket("resolved");}}>
                    <label>Internal developer notes<textarea value={developerNote} onChange={(event) => setDeveloperNote(event.target.value)} placeholder="Reproduction notes, suspected parser, fix branch, test result…"/></label>
                    <label>Client-facing resolution message<textarea required={detail.status !== "resolved"} value={resolutionNote} onChange={(event) => setResolutionNote(event.target.value)} placeholder="Explain what was fixed and what the client should do next."/></label>
                    <div className="ticket-resolution-actions">
                      {detail.status === "open" ? <button type="button" className="secondary" disabled={!!saving} onClick={() => void updateTicket("in_progress")}>{saving === "in_progress" ? "Saving…" : "Mark investigating"}</button> : null}
                      {detail.status !== "resolved" ? <button type="submit" className="primary" disabled={!!saving}>{saving === "resolved" ? "Resolving…" : "Resolve & close ticket"}</button> : <span>Resolved by {detail.resolvedBy} · {relativeTimestamp(detail.resolvedAt || detail.updatedAt,detail.resolvedAt || detail.updatedAt)}</span>}
                    </div>
                    {detail.status !== "resolved" ? <p>Resolving sends the client a notification to delete the failed conversion and try again, then permanently deletes the temporary PDF.</p> : null}
                  </form>
                </>
              ) : (
                <div className="developer-empty-detail"><strong>Select a complaint</strong><span>Its extraction snapshot and temporary PDF controls will appear here.</span></div>
              )}
            </section>
          </div>
        </section>
      </main>
      {notice ? <div className="toast">{notice}</div> : null}
    </div>
  );
}
