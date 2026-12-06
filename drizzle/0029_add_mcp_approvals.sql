CREATE TABLE `mcp_approvals` (
	`id` text PRIMARY KEY NOT NULL,
	`tool` text NOT NULL,
	`input` text NOT NULL,
	`caller_kind` text NOT NULL,
	`caller_id` text NOT NULL,
	`reason` text NOT NULL,
	`summary` text NOT NULL,
	`fingerprint` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`result` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`expires_at` text NOT NULL,
	`decided_at` text,
	CONSTRAINT "mcp_approvals_caller_kind" CHECK(caller_kind in ('key', 'access')),
	CONSTRAINT "mcp_approvals_status" CHECK(status in ('pending', 'executing', 'done', 'failed', 'rejected', 'expired'))
);
--> statement-breakpoint
CREATE INDEX `mcp_approvals_status_idx` ON `mcp_approvals` (`status`);--> statement-breakpoint
CREATE INDEX `mcp_approvals_caller_idx` ON `mcp_approvals` (`caller_id`,`created_at`);