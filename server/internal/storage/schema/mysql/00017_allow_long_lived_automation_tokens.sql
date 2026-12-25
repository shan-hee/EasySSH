-- +goose NO TRANSACTION
-- MySQL DDL commits implicitly. Restore the recovery point after interrupted DDL.
-- Protect data changes with a transaction and an error handler that rolls back.

-- +goose Up
ALTER TABLE automation_tokens MODIFY COLUMN expires_at datetime(3) NULL;

-- +goose Down
-- Abort if any token has no expiry. Never assign an arbitrary deadline.
-- Guard even when the server uses a non-strict SQL mode.
CREATE TEMPORARY TABLE token_expiry_guard (id INTEGER PRIMARY KEY);
INSERT INTO token_expiry_guard VALUES (1);
INSERT INTO token_expiry_guard SELECT 1 FROM automation_tokens WHERE expires_at IS NULL LIMIT 1;
DROP TEMPORARY TABLE token_expiry_guard;
ALTER TABLE automation_tokens MODIFY COLUMN expires_at datetime(3) NOT NULL;
