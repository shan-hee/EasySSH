-- +goose NO TRANSACTION
-- MySQL DDL commits implicitly. Restore the recovery point after interrupted DDL.
-- Protect data changes with a transaction and an error handler that rolls back.

-- +goose Up
ALTER TABLE servers ADD COLUMN favorite boolean NOT NULL DEFAULT false;
ALTER TABLE owners ADD COLUMN deployment_server_id char(36);
ALTER TABLE task_runs ADD COLUMN execution_text longtext;
ALTER TABLE task_runs ADD COLUMN channel varchar(16) NOT NULL DEFAULT '';
ALTER TABLE operation_records ADD COLUMN channel varchar(16) NOT NULL DEFAULT '';
ALTER TABLE ai_tool_executions ADD COLUMN channel varchar(16) NOT NULL DEFAULT '';

-- +goose Down
-- Downgrade discards preferences, inline execution snapshots and channel attribution.
ALTER TABLE ai_tool_executions DROP COLUMN channel;
ALTER TABLE operation_records DROP COLUMN channel;
ALTER TABLE task_runs DROP COLUMN channel;
ALTER TABLE task_runs DROP COLUMN execution_text;
ALTER TABLE owners DROP COLUMN deployment_server_id;
ALTER TABLE servers DROP COLUMN favorite;
