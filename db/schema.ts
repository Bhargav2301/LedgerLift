import { sql } from "drizzle-orm";
import { index, integer, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const workspaces = sqliteTable("workspaces", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  status: text("status", { enum: ["active", "suspended"] }).notNull().default("active"),
  legalName: text("legal_name").notNull().default(""),
  address: text("address").notNull().default(""),
  city: text("city").notNull().default(""),
  state: text("state").notNull().default(""),
  postalCode: text("postal_code").notNull().default(""),
  phone: text("phone").notNull().default(""),
  website: text("website").notNull().default(""),
  gstin: text("gstin").notNull().default(""),
  exportFooter: text("export_footer").notNull().default("Prepared with LedgerLift"),
  retentionDays: integer("retention_days").notNull().default(365),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [uniqueIndex("workspaces_name_unique").on(table.name)]);

export const users = sqliteTable("users", {
  id: text("id").primaryKey(),
  email: text("email").notNull(),
  name: text("name").notNull(),
  designation: text("designation").notNull().default("Chartered Accountant"),
  phone: text("phone").notNull().default(""),
  role: text("role", { enum: ["admin", "operator", "reviewer", "manager"] }).notNull(),
  status: text("status", { enum: ["invited", "active", "suspended"] }).notNull().default("invited"),
  workspaceId: text("workspace_id").notNull().references(() => workspaces.id),
  invitationToken: text("invitation_token"),
  invitedBy: text("invited_by"),
  invitedAt: text("invited_at"),
  acceptedAt: text("accepted_at"),
  lastActiveAt: text("last_active_at"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  uniqueIndex("users_email_unique").on(table.email),
  uniqueIndex("users_invitation_token_unique").on(table.invitationToken),
  index("users_workspace_idx").on(table.workspaceId),
  index("users_status_idx").on(table.status),
]);

export const auditEvents = sqliteTable("audit_events", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  actorEmail: text("actor_email").notNull(),
  action: text("action").notNull(),
  targetType: text("target_type").notNull(),
  targetId: text("target_id").notNull(),
  metadata: text("metadata").notNull().default("{}"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [index("audit_target_idx").on(table.targetType, table.targetId)]);

export const conversions = sqliteTable("conversions", {
  id: text("id").primaryKey(),
  workspaceId: text("workspace_id").notNull().references(() => workspaces.id),
  ownerUserId: text("owner_user_id").notNull().references(() => users.id),
  name: text("name").notNull(),
  sourceFileName: text("source_file_name").notNull(),
  fingerprint: text("fingerprint").notNull(),
  bank: text("bank").notNull().default("Bank pending detection"),
  period: text("period").notNull().default("Detected during extraction"),
  pages: integer("pages").notNull().default(0),
  confidence: real("confidence").notNull().default(0),
  status: text("status").notNull().default("Processing"),
  lifecycle: text("lifecycle", { enum: ["active", "archived"] }).notNull().default("active"),
  rowsJson: text("rows_json").notNull().default("[]"),
  warningsJson: text("warnings_json").notNull().default("[]"),
  scannedPages: integer("scanned_pages").notNull().default(0),
  exportedAt: text("exported_at"),
  reviewedAt: text("reviewed_at"),
  exportedBy: text("exported_by").notNull().default(""),
  reviewedBy: text("reviewed_by").notNull().default(""),
  summaryNote: text("summary_note").notNull().default(""),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  uniqueIndex("conversions_workspace_fingerprint_unique").on(table.workspaceId, table.fingerprint),
  index("conversions_workspace_updated_idx").on(table.workspaceId, table.updatedAt),
  index("conversions_owner_idx").on(table.ownerUserId),
  index("conversions_lifecycle_idx").on(table.workspaceId, table.lifecycle),
]);

export const pdfDocuments = sqliteTable("pdf_documents", {
  id: text("id").primaryKey(),
  workspaceId: text("workspace_id").notNull().references(() => workspaces.id),
  ownerUserId: text("owner_user_id").notNull().references(() => users.id),
  name: text("name").notNull(),
  sourceFileName: text("source_file_name").notNull(),
  fingerprint: text("fingerprint").notNull(),
  pages: integer("pages").notNull().default(0),
  nativePages: integer("native_pages").notNull().default(0),
  scannedPages: integer("scanned_pages").notNull().default(0),
  status: text("status", { enum: ["Ready", "Needs review", "Failed"] }).notNull().default("Ready"),
  cellConfidence: real("cell_confidence").notNull().default(0),
  structureConfidence: real("structure_confidence").notNull().default(0),
  sensitive: integer("sensitive", { mode: "boolean" }).notNull().default(false),
  sensitiveKindsJson: text("sensitive_kinds_json").notNull().default("[]"),
  sourceStored: integer("source_stored", { mode: "boolean" }).notNull().default(false),
  sourceObjectKey: text("source_object_key").notNull().default(""),
  sourceSize: integer("source_size").notNull().default(0),
  tablesJson: text("tables_json").notNull().default("[]"),
  warningsJson: text("warnings_json").notNull().default("[]"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  uniqueIndex("pdf_documents_workspace_fingerprint_unique").on(table.workspaceId, table.fingerprint),
  index("pdf_documents_workspace_updated_idx").on(table.workspaceId, table.updatedAt),
  index("pdf_documents_owner_idx").on(table.ownerUserId),
]);

export const pdfExportEvents = sqliteTable("pdf_export_events", {
  id: text("id").primaryKey(),
  workspaceId: text("workspace_id").notNull().references(() => workspaces.id),
  actorUserId: text("actor_user_id").notNull().references(() => users.id),
  actorEmail: text("actor_email").notNull(),
  documentId: text("document_id").notNull().references(() => pdfDocuments.id, { onDelete: "cascade" }),
  fileName: text("file_name").notNull(),
  format: text("format", { enum: ["pdf", "csv"] }).notNull(),
  rowCount: integer("row_count").notNull().default(0),
  status: text("status", { enum: ["completed", "failed"] }).notNull().default("completed"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  index("pdf_export_events_workspace_idx").on(table.workspaceId, table.createdAt),
  index("pdf_export_events_document_idx").on(table.documentId),
]);

export const exportEvents = sqliteTable("export_events", {
  id: text("id").primaryKey(),
  workspaceId: text("workspace_id").notNull().references(() => workspaces.id),
  actorUserId: text("actor_user_id").notNull().references(() => users.id),
  actorEmail: text("actor_email").notNull(),
  fileName: text("file_name").notNull(),
  conversionIdsJson: text("conversion_ids_json").notNull().default("[]"),
  rowCount: integer("row_count").notNull().default(0),
  workbookBase64: text("workbook_base64").notNull().default(""),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [index("export_events_workspace_idx").on(table.workspaceId, table.createdAt)]);

export const rateLimitBuckets = sqliteTable("rate_limit_buckets", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  count: integer("count").notNull().default(1),
  windowStartedAt: text("window_started_at").notNull(),
  expiresAt: text("expires_at").notNull(),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  index("rate_limit_scope_idx").on(table.scope, table.windowStartedAt),
  index("rate_limit_expiry_idx").on(table.expiresAt),
]);

export type DirectoryUser = typeof users.$inferSelect;
export type Workspace = typeof workspaces.$inferSelect;
export type Conversion = typeof conversions.$inferSelect;
export type PdfDocument = typeof pdfDocuments.$inferSelect;
