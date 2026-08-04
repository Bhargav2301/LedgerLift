import Link from "next/link";
import { AccessGate } from "../access-gate";
import { requireMember } from "../directory";
import ProductGuideReplay from "../product-guide-replay";

export const dynamic="force-dynamic";

const workflows=[
  {
    id:"access",number:"01",title:"Sign in and understand your workspace",summary:"LedgerLift separates every CA firm by workspace and attributes changes to the signed-in account.",
    steps:[
      "Open LedgerLift with the authenticated email that was invited by a workspace administrator.",
      "Confirm the firm name and your role in the lower-left identity card.",
      "Use Settings to update your name, designation, and phone. Only administrators can change firm identity and retention.",
    ],
    outcome:"You enter the correct firm workspace with the permissions assigned to your account.",
  },
  {
    id:"bank",number:"02",title:"Convert a bank statement",summary:"Use Bank Statements for transaction extraction, reconciliation, review, and accountant-ready Excel.",
    steps:[
      "Open Workspace or Statements and upload one or more PDF statements up to 50 MB each.",
      "For a password-protected PDF, enter the password in the secure browser prompt. LedgerLift does not save it.",
      "Machine-readable pages use their text layer; scan-only pages invoke OCR. The queue shows Processing, Needs review, or Ready.",
      "Open the conversion and compare its summary and transactions with the source page. Correct or bulk-accept flagged rows only after checking them.",
      "Choose Complete review, then export Excel. Reconciliation, formulas, optional analysis sheets, reviewer, and exporter details are included.",
    ],
    outcome:"A reviewed workbook is recorded in Export history and can be downloaded again.",
  },
  {
    id:"pdf",number:"03",title:"Use PDF Tools",summary:"Use one document workspace for extraction, conversion, page organization, and security operations.",
    steps:[
      "Extract: upload a general PDF. Native text and OCR feed the same document classifier and source-page review view.",
      "Convert: structured financial documents recommend Excel or CSV; narrative documents recommend Word or text; ambiguous files ask you to choose.",
      "Organize: merge, split, rotate, reorder, extract, or remove pages without changing their internal content.",
      "Security: use live protection, unlocking, redaction, flattening, metadata, and validation tools deliberately.",
      "If a document is flagged, compare it with the original and select Mark review complete before exporting.",
    ],
    outcome:"The selected output preserves the document’s structure and records the export actor and timestamp.",
  },
  {
    id:"mapping",number:"04",title:"Prepare audit workpapers from Excel",summary:"Map inconsistent branch exports into a clean template with visible formulas and lineage.",
    steps:[
      "Open Mapping rules and upload the empty Excel template that defines the final worksheet names and columns.",
      "Bulk upload branch workbooks, review the processing order, and move files when the required sequence differs.",
      "Confirm suggested header mappings. Resolve every flagged template field or mark it as an intentional blank.",
      "Choose the visible Excel controls for GST calculations, GSTIN checksum validation, master lookups, classification, duplicate checks, and source-output variance.",
      "For GST workbooks, verify B2B/B2C classification. Invalid GSTIN rows already declared as B2B remain in B2B and appear on Data Review.",
      "Review duplicate groups: repeated invoice values are kept once, same-rate entries consolidate, different rates remain separate, and the combined net total stays non-posting on Duplicate Summary.",
      "Download the organized workbook with filters, frozen headers, formula checks, VLOOKUP mapping evidence, reconciliation, and source order.",
    ],
    outcome:"A clean template-aligned workbook remains traceable to every input file and approved mapping.",
  },
  {
    id:"review",number:"05",title:"Review without hiding uncertainty",summary:"Low-confidence financial values never pass silently.",
    steps:[
      "Filter flagged rows or sections and use the source-page location to find the original value.",
      "Edit a row when a value is wrong. Use Review all only when the displayed values have already been checked.",
      "Complete review to record the reviewer and time. Any later correction invalidates the earlier review.",
      "Raise a complaint when extraction fails or the document layout cannot be reconstructed reliably.",
    ],
    outcome:"The export is backed by a visible review decision and retained audit evidence.",
  },
  {
    id:"history",number:"06",title:"Manage history and retention",summary:"Saved conversions and exports remain workspace-scoped.",
    steps:[
      "Use Statements to search active and archived conversions by file, bank, or status.",
      "Archive completed work to remove it from the active queue without deleting it.",
      "Use Exports to audit format, row count, actor, and time, and to download retained bank workbooks again.",
      "Permanently delete only after confirming the target. Administrators should download a recovery snapshot before cleanup.",
    ],
    outcome:"The workspace stays searchable and recoverable without retaining unnecessary records forever.",
  },
  {
    id:"admin",number:"07",title:"Administer users and operations",summary:"Administrator tools control access, company identity, recovery, and audit evidence.",
    steps:[
      "Invite each person by email, choose the correct firm workspace, and assign the least-powerful suitable role.",
      "Use Admin users to update roles, renew invitations, suspend access, or edit firm records.",
      "Use Operations to inspect failed work, service readiness, activity, retention eligibility, and recent conversions.",
      "Download backups regularly and before retention cleanup or high-risk changes.",
    ],
    outcome:"Access and operational changes remain attributable and reviewable.",
  },
];

const statuses=[
  ["Processing","LedgerLift is reading pages, running OCR where required, and reconstructing document structure."],
  ["Needs review","One or more values, rows, or sections require comparison with the source before export."],
  ["Ready","Extraction passed structural checks and has no unresolved review flags."],
  ["Failed","The file could not be opened, recognized, or mapped. Review the diagnostic and retry or raise a complaint."],
  ["Exported","A reviewed output was generated and recorded in Export history."],
];

export default async function HelpPage(){
  const member=await requireMember("/help");
  if(!member)return <AccessGate email="Authenticated account"/>;
  if(member.status!=="active")return <AccessGate email={member.email} reason={member.status==="suspended"?"suspended":"not-invited"}/>;
  return <div className="admin-shell help-shell">
    <aside className="sidebar settings-sidebar">
      <div className="brand"><span className="brand-mark">LL</span><span>LedgerLift</span></div>
      <nav aria-label="Help navigation">
        <Link data-guide-nav="workspace" className="nav-item" href="/">Workspace</Link>
        <Link data-guide-nav="pdf-extract" className="nav-item" href="/pdf-tools">PDF Tools</Link>
        <Link data-guide-nav="mapping-rules" className="nav-item" href="/mapping-rules">Mapping rules</Link>
        <Link data-guide-nav="settings" className="nav-item" href="/settings">Settings</Link>
        {member.role==="admin"?<Link data-guide-nav="operations" className="nav-item" href="/admin/operations">Operations</Link>:null}
        <Link data-guide-nav="product-guide" className="nav-item active" href="/help">Product guide</Link>
      </nav>
      <div className="sidebar-note"><div><strong>Review before export</strong><span>Financial data remains workspace-isolated and auditable.</span></div></div>
      <div className="admin-identity"><span className="avatar">{member.name.split(/\s+/).slice(0,2).map(part=>part[0]).join("").toUpperCase()}</span><span><strong>{member.name}</strong><small>{member.workspaceName}</small></span></div>
    </aside>
    <main className="main settings-main">
      <header className="topbar"><div className="crumb">LedgerLift / <strong>Product guide</strong></div><div className="top-actions"><Link className="secondary compact" href="/">Return to workspace</Link></div></header>
      <section className="content help-content">
        <div data-guide-target="guide-heading" className="page-heading help-heading"><div><p className="eyebrow">PRODUCT GUIDE</p><h1>From PDF upload to reviewed output</h1><p>A practical operating guide for bank statements, general PDFs, Excel workpapers, OCR, review, exports, access, and recovery.</p></div><span className="guide-version">Guide version 2 · Account-aware</span></div>

        <ProductGuideReplay/>

        <section className="guide-principles" aria-label="Tutorial behavior">
          <article><b>First login</b><span>The guided tutorial starts automatically once for each account.</span></article>
          <article><b>Progressive tabs</b><span>A tab’s steps appear only after you open that tab for the first time in the active run.</span></article>
          <article><b>Skip safely</b><span>Skip ends the current run. Your normal LedgerLift work is never blocked.</span></article>
          <article><b>Replay anytime</b><span>Restart here without erasing the original completion or skip history.</span></article>
        </section>

        <nav className="guide-jump-links" aria-label="Product guide sections">{workflows.map(item=><a href={`#${item.id}`} key={item.id}>{item.number} {item.title}</a>)}</nav>

        <div className="guide-workflows">{workflows.map(workflow=><article className="card guide-workflow" id={workflow.id} key={workflow.id}>
          <header><span>{workflow.number}</span><div><h2>{workflow.title}</h2><p>{workflow.summary}</p></div></header>
          <ol>{workflow.steps.map(step=><li key={step}>{step}</li>)}</ol>
          <footer><b>Expected result</b><span>{workflow.outcome}</span></footer>
        </article>)}</div>

        <section className="card guide-status-card"><div><p className="eyebrow">STATUS REFERENCE</p><h2>What each status means</h2><p>Use the status to decide the next safe action instead of assuming every warning is an OCR failure.</p></div><div>{statuses.map(([status,meaning])=><article key={status}><span className={`status ${status.toLowerCase().replaceAll(" ","-")}`}>{status}</span><p>{meaning}</p></article>)}</div></section>

        <section className="card support-runbook"><div><p className="eyebrow">WHEN SOMETHING FAILS</p><h2>Operator response</h2></div><ol>
          <li>Read the diagnostic to determine whether the failure is file access, OCR recognition, or document structure.</li>
          <li>Retry a protected PDF with the correct password; delete and re-upload saved failed conversions after parser updates.</li>
          <li>Compare flagged values with the source. Do not mark review complete just to enable export.</li>
          <li>Raise a complaint with a concise description when values remain missing, shifted, duplicated, or mapped to the wrong columns.</li>
          <li>Administrators can inspect Operations; developers can investigate the attached diagnostics and notify the reporter after resolution.</li>
        </ol></section>
      </section>
    </main>
  </div>;
}
