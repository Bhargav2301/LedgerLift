PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_pdf_export_events` (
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
	FOREIGN KEY (`document_id`) REFERENCES `pdf_documents`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_pdf_export_events`("id", "workspace_id", "actor_user_id", "actor_email", "document_id", "file_name", "format", "row_count", "status", "created_at") SELECT "id", "workspace_id", "actor_user_id", "actor_email", "document_id", "file_name", "format", "row_count", "status", "created_at" FROM `pdf_export_events`;--> statement-breakpoint
DROP TABLE `pdf_export_events`;--> statement-breakpoint
ALTER TABLE `__new_pdf_export_events` RENAME TO `pdf_export_events`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `pdf_export_events_workspace_idx` ON `pdf_export_events` (`workspace_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `pdf_export_events_document_idx` ON `pdf_export_events` (`document_id`);