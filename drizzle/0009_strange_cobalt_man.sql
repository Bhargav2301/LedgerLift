ALTER TABLE `pdf_documents` ADD `reviewed_at` text;--> statement-breakpoint
ALTER TABLE `pdf_documents` ADD `reviewed_by` text DEFAULT '' NOT NULL;