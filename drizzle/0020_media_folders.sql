CREATE TABLE `media_folders` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL REFERENCES `users`(`id`) ON DELETE CASCADE,
	`name` text NOT NULL,
	`created_at` integer NOT NULL
);
CREATE UNIQUE INDEX `media_folders_user_name_uq` ON `media_folders` (`user_id`, `name`);
CREATE TABLE `media_folder_items` (
	`storage_key` text PRIMARY KEY NOT NULL,
	`folder_id` text NOT NULL REFERENCES `media_folders`(`id`) ON DELETE CASCADE
);
CREATE INDEX `media_folder_items_folder_idx` ON `media_folder_items` (`folder_id`);
