CREATE TABLE `mcp_writes` (
	`id` text PRIMARY KEY NOT NULL,
	`tool` text NOT NULL,
	`caller_kind` text NOT NULL,
	`caller_id` text NOT NULL,
	`target_id` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	CONSTRAINT "mcp_writes_caller_kind" CHECK(caller_kind in ('key', 'access'))
);
--> statement-breakpoint
CREATE INDEX `mcp_writes_created_idx` ON `mcp_writes` (`created_at`);