CREATE TABLE `pdf_documents` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`owner_user_id` text NOT NULL,
	`name` text NOT NULL,
	`source_file_name` text NOT NULL,
	`fingerprint` text NOT NULL,
	`pages` integer DEFAULT 0 NOT NULL,
	`native_pages` integer DEFAULT 0 NOT NULL,
	`scanned_pages` integer DEFAULT 0 NOT NULL,
	`status` text DEFAULT 'Ready' NOT NULL,
	`tables_json` text DEFAULT '[]' NOT NULL,
	`warnings_json` text DEFAULT '[]' NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`owner_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `pdf_documents_workspace_fingerprint_unique` ON `pdf_documents` (`workspace_id`,`fingerprint`);--> statement-breakpoint
CREATE INDEX `pdf_documents_workspace_updated_idx` ON `pdf_documents` (`workspace_id`,`updated_at`);--> statement-breakpoint
CREATE INDEX `pdf_documents_owner_idx` ON `pdf_documents` (`owner_user_id`);