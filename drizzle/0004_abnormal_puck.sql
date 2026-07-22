ALTER TABLE `conversions` ADD `exported_by` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `conversions` ADD `reviewed_by` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `conversions` ADD `summary_note` text DEFAULT '' NOT NULL;