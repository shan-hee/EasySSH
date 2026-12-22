-- +goose Up
CREATE TABLE desktop_mcp_clients (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL COLLATE NOCASE UNIQUE,
    client_app TEXT NOT NULL,
    permission_mode TEXT NOT NULL CHECK(permission_mode IN ('read_only','ask','full_control')),
    scope_json TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    credential TEXT NOT NULL,
    credential_prefix TEXT NOT NULL,
    expires_at TEXT NOT NULL DEFAULT '',
    revoked_at TEXT NOT NULL DEFAULT '',
    last_used_at TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

ALTER TABLE desktop_task_runs ADD COLUMN mcp_client_id TEXT NOT NULL DEFAULT '';
ALTER TABLE desktop_task_runs ADD COLUMN mcp_client_name TEXT NOT NULL DEFAULT '';
ALTER TABLE activity_logs ADD COLUMN mcp_client_id TEXT NOT NULL DEFAULT '';
CREATE INDEX idx_desktop_task_mcp ON desktop_task_runs(mcp_client_id,created_at DESC) WHERE mcp_client_id <> '';
CREATE INDEX idx_activity_mcp ON activity_logs(mcp_client_id,created_at DESC) WHERE mcp_client_id <> '';

-- +goose Down
-- Removing MCP support discards local grants and task/client associations.
DROP INDEX idx_activity_mcp;
DROP INDEX idx_desktop_task_mcp;
ALTER TABLE activity_logs DROP COLUMN mcp_client_id;
ALTER TABLE desktop_task_runs DROP COLUMN mcp_client_name;
ALTER TABLE desktop_task_runs DROP COLUMN mcp_client_id;
DROP TABLE desktop_mcp_clients;
