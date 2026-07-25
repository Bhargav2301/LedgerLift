CREATE TABLE `pdf_export_events` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`actor_user_id` text NOT NULL,
	`actor_email` text NOT NULL,
	`document_id` text NOT NULL,
	`file_name` text NOT NULL,
	`format` text NOT NULL,
	`row_count` integer DEFAULT 0 NOT NULL,
	`status` text DEFAULT 'completed' NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`actor_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`document_id`) REFERENCES `pdf_documents`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `pdf_export_events_workspace_idx` ON `pdf_export_events` (`workspace_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `pdf_export_events_document_idx` ON `pdf_export_events` (`document_id`);--> statement-breakpoint
ALTER TABLE `pdf_documents` ADD `cell_confidence` real DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `pdf_documents` ADD `structure_confidence` real DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `pdf_documents` ADD `sensitive` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `pdf_documents` ADD `sensitive_kinds_json` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `pdf_documents` ADD `source_stored` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `pdf_documents` ADD `source_object_key` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `pdf_documents` ADD `source_size` integer DEFAULT 0 NOT NULL;
