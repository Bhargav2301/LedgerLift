CREATE TABLE `conversions` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`owner_user_id` text NOT NULL,
	`name` text NOT NULL,
	`source_file_name` text NOT NULL,
	`fingerprint` text NOT NULL,
	`bank` text DEFAULT 'Bank pending detection' NOT NULL,
	`period` text DEFAULT 'Detected during extraction' NOT NULL,
	`pages` integer DEFAULT 0 NOT NULL,
	`confidence` real DEFAULT 0 NOT NULL,
	`status` text DEFAULT 'Processing' NOT NULL,
	`lifecycle` text DEFAULT 'active' NOT NULL,
	`rows_json` text DEFAULT '[]' NOT NULL,
	`warnings_json` text DEFAULT '[]' NOT NULL,
	`scanned_pages` integer DEFAULT 0 NOT NULL,
	`exported_at` text,
	`reviewed_at` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`owner_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `conversions_workspace_fingerprint_unique` ON `conversions` (`workspace_id`,`fingerprint`);--> statement-breakpoint
CREATE INDEX `conversions_workspace_updated_idx` ON `conversions` (`workspace_id`,`updated_at`);--> statement-breakpoint
CREATE INDEX `conversions_owner_idx` ON `conversions` (`owner_user_id`);--> statement-breakpoint
CREATE INDEX `conversions_lifecycle_idx` ON `conversions` (`workspace_id`,`lifecycle`);--> statement-breakpoint
CREATE TABLE `export_events` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`actor_user_id` text NOT NULL,
	`actor_email` text NOT NULL,
	`file_name` text NOT NULL,
	`conversion_ids_json` text DEFAULT '[]' NOT NULL,
	`row_count` integer DEFAULT 0 NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`actor_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `export_events_workspace_idx` ON `export_events` (`workspace_id`,`created_at`);--> statement-breakpoint
ALTER TABLE `users` ADD `phone` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `workspaces` ADD `legal_name` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `workspaces` ADD `address` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `workspaces` ADD `city` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `workspaces` ADD `state` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `workspaces` ADD `postal_code` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `workspaces` ADD `phone` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `workspaces` ADD `website` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `workspaces` ADD `gstin` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `workspaces` ADD `export_footer` text DEFAULT 'Prepared with LedgerLift' NOT NULL;--> statement-breakpoint
ALTER TABLE `workspaces` ADD `retention_days` integer DEFAULT 365 NOT NULL;