ALTER TABLE `clients` ADD `phone` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `quotes` ADD `contact_phone` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `recurring_schedules` ADD `end_date` text;--> statement-breakpoint
ALTER TABLE `recurring_schedules` ADD `max_runs` integer;--> statement-breakpoint
ALTER TABLE `recurring_schedules` ADD `run_count` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `settings` ADD `time_zone` text DEFAULT 'Asia/Colombo' NOT NULL;