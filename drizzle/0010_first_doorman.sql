ALTER TABLE `users` ADD `product_guide_version` integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE `users` ADD `product_guide_status` text DEFAULT 'not_started' NOT NULL;--> statement-breakpoint
ALTER TABLE `users` ADD `product_guide_run_mode` text DEFAULT 'auto' NOT NULL;--> statement-breakpoint
ALTER TABLE `users` ADD `product_guide_visited_tabs_json` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `users` ADD `product_guide_auto_started_at` text;--> statement-breakpoint
ALTER TABLE `users` ADD `product_guide_started_at` text;--> statement-breakpoint
ALTER TABLE `users` ADD `product_guide_finished_at` text;--> statement-breakpoint
ALTER TABLE `users` ADD `product_guide_replay_count` integer DEFAULT 0 NOT NULL;