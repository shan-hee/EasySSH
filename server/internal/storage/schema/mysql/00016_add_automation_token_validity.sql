-- +goose NO TRANSACTION
-- MySQL DDL commits implicitly. Restore the recovery point after interrupted DDL.
-- Protect data changes with a transaction and an error handler that rolls back.

-- +goose Up
ALTER TABLE automation_tokens ADD COLUMN starts_at datetime(3) NULL;

-- +goose Down
-- Schema 15 has no activation time. Refuse to lose a configured start.
CREATE TEMPORARY TABLE token_window_guard (id INTEGER PRIMARY KEY);
INSERT INTO token_window_guard VALUES (1);
INSERT INTO token_window_guard SELECT 1 FROM automation_tokens WHERE starts_at IS NOT NULL LIMIT 1;
DROP TABLE token_window_guard;
ALTER TABLE automation_tokens DROP COLUMN starts_at;
