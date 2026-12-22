CREATE TABLE `instagram_automations` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL REFERENCES `users`(`id`) ON DELETE CASCADE,
	`connection_id` text NOT NULL,
	`storage_keys` text NOT NULL,
	`run_at` integer NOT NULL,
	`interval_days` integer,
	`active` integer NOT NULL DEFAULT 1,
	`last_draft_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
CREATE INDEX `instagram_automations_due_idx` ON `instagram_automations` (`active`, `run_at`);
CREATE INDEX `instagram_automations_user_idx` ON `instagram_automations` (`user_id`);
