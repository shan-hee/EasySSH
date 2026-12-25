-- Goose wraps each direction and its version record in a transaction.

-- +goose Up
CREATE TABLE "automation_tokens_new" (
  "session_id" char(36) PRIMARY KEY,
  "name" varchar(100) NOT NULL,
  "grant_id" char(36) NOT NULL,
  "grant_version" bigint NOT NULL,
  "token_hash" varchar(64) NOT NULL UNIQUE,
  "created_at" datetime NOT NULL,
  "last_seen_at" datetime NOT NULL,
  "expires_at" datetime,
  "revoked_at" datetime,
  "token_cipher" TEXT,
  "starts_at" datetime,
  FOREIGN KEY ("grant_id") REFERENCES "grants" ("id") ON DELETE CASCADE
);
INSERT INTO automation_tokens_new (
  session_id, name, grant_id, grant_version, token_hash, created_at,
  last_seen_at, expires_at, revoked_at, token_cipher, starts_at
)
SELECT session_id, name, grant_id, grant_version, token_hash, created_at,
       last_seen_at, expires_at, revoked_at, token_cipher, starts_at
FROM automation_tokens;
DROP TABLE automation_tokens;
ALTER TABLE automation_tokens_new RENAME TO automation_tokens;

-- +goose Down
-- Abort if any token has no expiry. Never assign an arbitrary deadline.
CREATE TABLE "automation_tokens_new" (
  "session_id" char(36) PRIMARY KEY,
  "name" varchar(100) NOT NULL,
  "grant_id" char(36) NOT NULL,
  "grant_version" bigint NOT NULL,
  "token_hash" varchar(64) NOT NULL UNIQUE,
  "created_at" datetime NOT NULL,
  "last_seen_at" datetime NOT NULL,
  "expires_at" datetime NOT NULL,
  "revoked_at" datetime,
  "token_cipher" TEXT,
  "starts_at" datetime,
  FOREIGN KEY ("grant_id") REFERENCES "grants" ("id") ON DELETE CASCADE
);
INSERT INTO automation_tokens_new (
  session_id, name, grant_id, grant_version, token_hash, created_at,
  last_seen_at, expires_at, revoked_at, token_cipher, starts_at
)
SELECT session_id, name, grant_id, grant_version, token_hash, created_at,
       last_seen_at, expires_at, revoked_at, token_cipher, starts_at
FROM automation_tokens;
DROP TABLE automation_tokens;
ALTER TABLE automation_tokens_new RENAME TO automation_tokens;
