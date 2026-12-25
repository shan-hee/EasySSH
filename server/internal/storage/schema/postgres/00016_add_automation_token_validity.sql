-- Goose wraps each direction and its version record in a transaction.

-- +goose Up
ALTER TABLE automation_tokens ADD COLUMN starts_at timestamptz NULL;

-- +goose Down
-- Schema 15 has no activation time. Refuse to lose a configured start.
CREATE TEMPORARY TABLE token_window_guard (id INTEGER PRIMARY KEY);
INSERT INTO token_window_guard VALUES (1);
INSERT INTO token_window_guard SELECT 1 FROM automation_tokens WHERE starts_at IS NOT NULL LIMIT 1;
DROP TABLE token_window_guard;
ALTER TABLE automation_tokens DROP COLUMN starts_at;
