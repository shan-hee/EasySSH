-- +goose NO TRANSACTION
-- MySQL DDL commits implicitly. Restore the recovery point after interrupted DDL.
-- Protect data changes with a transaction and an error handler that rolls back.

-- +goose Up
ALTER TABLE `grants` ADD COLUMN `context_scopes` varchar(128) NOT NULL DEFAULT '{"server":true,"group":false,"global":false}';

CREATE TABLE `ops_contexts` (
  `id` char(36) NOT NULL PRIMARY KEY,
  `owner_id` char(36) NOT NULL,
  `scope_type` varchar(16) NOT NULL,
  `scope_id` varchar(36) NOT NULL DEFAULT '',
  `content_markdown` text NOT NULL,
  `version` bigint NOT NULL DEFAULT 1,
  `updated_by` char(36) NOT NULL,
  `created_at` datetime(3) NOT NULL,
  `updated_at` datetime(3) NOT NULL,
  UNIQUE KEY `uk_ops_contexts_owner_scope` (`owner_id`, `scope_type`, `scope_id`),
  CONSTRAINT `ck_ops_contexts_scope_type` CHECK (`scope_type` IN ('global', 'group', 'server')),
  CONSTRAINT `fk_ops_contexts_owner` FOREIGN KEY (`owner_id`) REFERENCES `owners` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_ops_contexts_updated_by` FOREIGN KEY (`updated_by`) REFERENCES `owners` (`id`) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
CREATE INDEX `idx_ops_contexts_owner` ON `ops_contexts` (`owner_id`);
CREATE INDEX `idx_ops_contexts_scope` ON `ops_contexts` (`scope_type`, `scope_id`);

CREATE TABLE `ops_context_revisions` (
  `id` char(36) NOT NULL PRIMARY KEY,
  `owner_id` char(36) NOT NULL,
  `context_id` char(36) NOT NULL,
  `scope_type` varchar(16) NOT NULL,
  `scope_id` varchar(36) NOT NULL DEFAULT '',
  `content_markdown` text NOT NULL,
  `version` bigint NOT NULL,
  `updated_by` char(36) NOT NULL,
  `created_at` datetime(3) NOT NULL,
  CONSTRAINT `ck_ops_context_revisions_scope_type` CHECK (`scope_type` IN ('global', 'group', 'server')),
  CONSTRAINT `fk_ops_context_revisions_owner` FOREIGN KEY (`owner_id`) REFERENCES `owners` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_ops_context_revisions_context` FOREIGN KEY (`context_id`) REFERENCES `ops_contexts` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_ops_context_revisions_updated_by` FOREIGN KEY (`updated_by`) REFERENCES `owners` (`id`) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
CREATE INDEX `idx_ops_context_revisions_owner` ON `ops_context_revisions` (`owner_id`);
CREATE INDEX `idx_ops_context_revisions_context` ON `ops_context_revisions` (`context_id`, `version`);

CREATE TABLE `ops_context_proposals` (
  `id` char(36) NOT NULL PRIMARY KEY,
  `owner_id` char(36) NOT NULL,
  `scope_type` varchar(16) NOT NULL,
  `scope_id` varchar(36) NOT NULL DEFAULT '',
  `base_version` bigint NOT NULL DEFAULT 0,
  `proposed_content` text NOT NULL,
  `diff` text NOT NULL,
  `reason` varchar(256) NOT NULL DEFAULT '',
  `proposed_by` char(36) NOT NULL,
  `status` varchar(16) NOT NULL DEFAULT 'pending',
  `created_at` datetime(3) NOT NULL,
  `updated_at` datetime(3) NOT NULL,
  CONSTRAINT `ck_ops_context_proposals_scope_type` CHECK (`scope_type` IN ('global', 'group', 'server')),
  CONSTRAINT `ck_ops_context_proposals_base_version` CHECK (`base_version` >= 0),
  CONSTRAINT `ck_ops_context_proposals_status` CHECK (`status` IN ('pending', 'applied', 'dismissed', 'conflict')),
  CONSTRAINT `fk_ops_context_proposals_owner` FOREIGN KEY (`owner_id`) REFERENCES `owners` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_ops_context_proposals_proposed_by` FOREIGN KEY (`proposed_by`) REFERENCES `owners` (`id`) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
CREATE INDEX `idx_ops_context_proposals_owner_status` ON `ops_context_proposals` (`owner_id`, `status`);
CREATE INDEX `idx_ops_context_proposals_scope` ON `ops_context_proposals` (`scope_type`, `scope_id`);

-- +goose Down
-- Downgrade removes all operations context content, revisions, proposals, and
-- context-sharing permissions. Restore the pre-upgrade recovery point first.
DROP TABLE `ops_context_proposals`;
DROP TABLE `ops_context_revisions`;
DROP TABLE `ops_contexts`;
ALTER TABLE `grants` DROP COLUMN `context_scopes`;
