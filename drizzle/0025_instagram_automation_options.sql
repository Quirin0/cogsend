ALTER TABLE `instagram_automations` ADD `random_order` integer NOT NULL DEFAULT 0;
ALTER TABLE `instagram_automations` ADD `avoid_repeats` integer NOT NULL DEFAULT 0;
ALTER TABLE `instagram_automations` ADD `used_storage_keys` text NOT NULL DEFAULT '[]';
