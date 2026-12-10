-- SQLite adds a column with a CHECK in place, so invoices is not rebuilt.
-- invoice_items, email_log and invoice_events point at it, and a rebuild would
-- need the link parking that 0020 does. quote_events has no inbound
-- references, so it is rebuilt to widen its type CHECK, as in 0022.
ALTER TABLE `invoices` ADD `paid_on` text;--> statement-breakpoint
ALTER TABLE `invoices` ADD `payment_method` text CONSTRAINT "invoices_payment_method" CHECK(payment_method is null or payment_method in ('bank_transfer', 'cash', 'card', 'cheque', 'online', 'other'));--> statement-breakpoint
ALTER TABLE `invoices` ADD `payment_reference` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `invoices` ADD `viewed_at` text;--> statement-breakpoint
ALTER TABLE `invoices` ADD `last_viewed_at` text;--> statement-breakpoint
ALTER TABLE `invoices` ADD `view_count` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `quotes` ADD `viewed_at` text;--> statement-breakpoint
ALTER TABLE `quotes` ADD `last_viewed_at` text;--> statement-breakpoint
ALTER TABLE `quotes` ADD `view_count` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `invoice_items` ADD `details` text DEFAULT '' NOT NULL;--> statement-breakpoint
CREATE TABLE `invoice_events` (
	`id` text PRIMARY KEY NOT NULL,
	`invoice_id` text NOT NULL,
	`type` text NOT NULL,
	`detail` text DEFAULT '' NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`invoice_id`) REFERENCES `invoices`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "invoice_events_type" CHECK(type in ('created', 'edited', 'sent', 'emailed', 'reminded', 'viewed', 'overdue', 'paid', 'unpaid', 'voided', 'advance_paid', 'advance_unpaid'))
);
--> statement-breakpoint
CREATE INDEX `invoice_events_invoice_idx` ON `invoice_events` (`invoice_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `__new_quote_events` (
	`id` text PRIMARY KEY NOT NULL,
	`quote_id` text NOT NULL,
	`type` text NOT NULL,
	`detail` text DEFAULT '' NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`quote_id`) REFERENCES `quotes`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "quote_events_type" CHECK(type in ('received', 'created', 'edited', 'sent', 'reminded', 'accepted', 'declined', 'expired', 'dismissed', 'reopened', 'converted', 'viewed'))
);
--> statement-breakpoint
INSERT INTO `__new_quote_events`("id", "quote_id", "type", "detail", "created_at") SELECT "id", "quote_id", "type", "detail", "created_at" FROM `quote_events`;--> statement-breakpoint
DROP TABLE `quote_events`;--> statement-breakpoint
ALTER TABLE `__new_quote_events` RENAME TO `quote_events`;--> statement-breakpoint
CREATE INDEX `quote_events_quote_idx` ON `quote_events` (`quote_id`,`created_at`);
