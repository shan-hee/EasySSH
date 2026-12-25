-- Goose wraps each direction and its version record in a transaction.

-- +goose Up
ALTER TABLE automation_tokens ALTER COLUMN expires_at DROP NOT NULL;

-- +goose Down
-- Abort if any token has no expiry. Never assign an arbitrary deadline.
ALTER TABLE automation_tokens ALTER COLUMN expires_at SET NOT NULL;
