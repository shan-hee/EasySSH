-- +goose Up
-- Recoverable conversations already have a separate recycle_bin payload.
-- Keep the session IDs and timestamps used by device synchronization.
DELETE FROM ai_messages WHERE session_id IN (SELECT id FROM ai_sessions WHERE deleted_at IS NOT NULL);
DELETE FROM ai_model_messages WHERE session_id IN (SELECT id FROM ai_sessions WHERE deleted_at IS NOT NULL);
DELETE FROM ai_session_tasks WHERE session_id IN (SELECT id FROM ai_sessions WHERE deleted_at IS NOT NULL);
UPDATE ai_sessions SET title='', list_title='', title_folded='', search_text='', search_folded='',
    preview='', message_count=0, task_count=0, context_summary='', context_summary_turns=0
WHERE deleted_at IS NOT NULL;

DELETE FROM operation_resources WHERE NOT EXISTS (
    SELECT 1 FROM operation_records WHERE id=operation_resources.record_id
);

-- Only replace byte-identical inline results from the same actor.
UPDATE operation_records SET detail_json=''
WHERE source_table='task_runs' AND type='execution' AND detail_json<>''
  AND task_content_id IS NULL AND detail_content_id IS NULL AND EXISTS (
    SELECT 1 FROM task_runs t WHERE t.id=operation_records.source_id AND t.content_id IS NULL
      AND t.actor_kind=operation_records.actor_kind AND t.actor_id=operation_records.actor_id
      AND t.actor_session_id=operation_records.actor_session_id AND t.actor_grant_id=operation_records.actor_grant_id
      AND CAST(t.result_json AS BINARY)=CAST(operation_records.detail_json AS BINARY)
);

-- +goose Down
-- Deleted conversation bodies and dangling resource rows require a backup to restore.
UPDATE operation_records SET detail_json=COALESCE((
    SELECT t.result_json FROM task_runs t WHERE t.id=operation_records.source_id AND t.content_id IS NULL
      AND t.actor_kind=operation_records.actor_kind AND t.actor_id=operation_records.actor_id
      AND t.actor_session_id=operation_records.actor_session_id AND t.actor_grant_id=operation_records.actor_grant_id
),'')
WHERE source_table='task_runs' AND type='execution' AND detail_json=''
  AND task_content_id IS NULL AND detail_content_id IS NULL;
