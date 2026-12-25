package schema

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"fmt"
	"io/fs"
	"strconv"
	"strings"

	"github.com/easyssh/shared/dbmigration"
)

// Goose records a version even when Up contains only comments. A hot reload
// can embed the generator's unfinished template as soon as schema.go changes.
// Reject it before creating a recovery journal or initializing a new database.
func validateMigrationSQL(files fs.FS) error {
	names, err := fs.Glob(files, "*.sql")
	if err != nil {
		return err
	}
	for _, name := range names {
		data, err := fs.ReadFile(files, name)
		if err != nil {
			return err
		}
		_, body, _ := strings.Cut(string(data), "-- +goose Up")
		up, down, _ := strings.Cut(body, "-- +goose Down")
		if !hasMigrationSQL(up) {
			return fmt.Errorf("%s: empty Goose Up section; complete the migration and rebuild", name)
		}
		if name != "00001_initial.sql" && !hasMigrationSQL(down) {
			return fmt.Errorf("%s: empty Goose Down section; complete the migration and rebuild", name)
		}
	}
	return nil
}

// Only check for a statement. Goose owns SQL parsing and dialect directives.
func hasMigrationSQL(section string) bool {
	for {
		section = strings.TrimSpace(section)
		switch {
		case strings.HasPrefix(section, "--"):
			_, section, _ = strings.Cut(section, "\n")
		case strings.HasPrefix(section, "/*"):
			_, section, _ = strings.Cut(section, "*/")
		default:
			return section != ""
		}
	}
}

// UpgradeDigest binds an interrupted upgrade to exactly the scripts it started
// with. Never edit a released migration; add a new version instead.
func UpgradeDigest(driver string, from int64) (string, error) {
	definition, err := Definition(driver)
	if err != nil {
		return "", err
	}
	entries, err := fs.ReadDir(definition.Files, ".")
	if err != nil {
		return "", err
	}
	hash := sha256.New()
	next := from + 1
	for _, entry := range entries {
		prefix, _, ok := strings.Cut(entry.Name(), "_")
		version, err := strconv.ParseInt(prefix, 10, 64)
		if !ok || err != nil || version <= from || version > Version {
			continue
		}
		if version != next {
			return "", fmt.Errorf("missing migration version %d", next)
		}
		data, err := fs.ReadFile(definition.Files, entry.Name())
		if err != nil {
			return "", err
		}
		if driver != "mysql" && strings.Contains(string(data), "+goose NO TRANSACTION") {
			return "", fmt.Errorf("automatic upgrade requires transactional migration %s", entry.Name())
		}
		fmt.Fprintf(hash, "%s\x00%s\x00", entry.Name(), data)
		next++
	}
	if next != Version+1 {
		return "", fmt.Errorf("incomplete upgrade path from schema %d", from)
	}
	return fmt.Sprintf("%x", hash.Sum(nil)), nil
}

// CheckUpgradeSource verifies versioned columns before startup, migration, or
// backup/restore. A version marker must agree with the actual structure.
func CheckUpgradeSource(ctx context.Context, db *sql.DB, driver string, version int64) error {
	if version < BaselineVersion || version > Version {
		return fmt.Errorf("unsupported source schema %d", version)
	}
	// These columns are unchanged from the immutable baseline.
	for _, query := range []string{
		"SELECT session_id,name,grant_id,grant_version,token_hash,created_at,last_seen_at,expires_at,revoked_at FROM automation_tokens WHERE 1=0",
		"SELECT server_id,enabled,port,tls FROM server_vnc_configs WHERE 1=0",
		"SELECT server_id,enabled,port,security,ignore_certificate FROM server_rdp_configs WHERE 1=0",
		"SELECT id,owner_id,name,token_cipher,bot_id,bot_username,server_ids_json,permission_mode,enabled,next_update_id,bind_code_hash,bind_expires_at,last_poll_at,last_error,created_at,updated_at FROM chat_connections WHERE 1=0",
		"SELECT id,connection_id,user_id,chat_id,display_name,current_session_id,revoked_at,created_at FROM chat_bindings WHERE 1=0",
		"SELECT id,binding_id,session_id,task_id,digest,expires_at,used_at FROM chat_approvals WHERE 1=0",
		"SELECT revision FROM chat_connections WHERE 1=0",
		"SELECT message_count,watching FROM chat_bindings WHERE 1=0",
		"SELECT provider,app_id FROM chat_connections WHERE 1=0",
		"SELECT external_user_id,external_chat_id FROM chat_bindings WHERE 1=0",
		"SELECT id,connection_id,created_at FROM chat_received_events WHERE 1=0",
		"SELECT jump_server_id FROM servers WHERE 1=0",
	} {
		rows, err := db.QueryContext(ctx, query)
		if err != nil {
			return fmt.Errorf("schema %d has incomplete columns: %w", version, err)
		}
		if err = rows.Close(); err != nil {
			return err
		}
	}
	columnsByTable := make(map[string][]string)
	for _, field := range []struct {
		table, column string
		present       bool
	}{
		{"security_config", "csrf_trusted_origins", version == BaselineVersion},
		{"system_config", "public_url", version < 3},
		{"automation_tokens", "token_cipher", version >= 4},
		{"automation_tokens", "starts_at", version >= 16},
		{"system_config", "task_retention_days", version >= 6},
		{"system_config", "log_retention_days", version >= 6},
		{"system_config", "deleted_retention_days", version >= 7},
		{"scripts", "deleted_at", version < 7},
		{"chat_connections", "system_prompt", version >= 10},
		{"ai_sessions", "context_summary", version >= 11},
		{"servers", "favorite", version >= 13},
		{"owners", "deployment_server_id", version >= 13},
		{"task_runs", "execution_text", version >= 13},
		{"task_runs", "channel", version >= 13},
		{"operation_records", "channel", version >= 13},
		{"ai_tool_executions", "channel", version >= 13},
		{"owners", "deployment_location_mode", version >= 14},
		{"owners", "deployment_latitude", version >= 14},
		{"owners", "deployment_longitude", version >= 14},
		{"owners", "deployment_country_code", version >= 14},
		{"owners", "deployment_region", version >= 14},
		{"owners", "deployment_city", version >= 14},
		{"grants", "context_scopes", version >= 15},
	} {
		columns, found := columnsByTable[field.table]
		if !found {
			var err error
			columns, err = dbmigration.Columns(ctx, db, driver, field.table)
			if err != nil {
				return fmt.Errorf("read %s columns: %w", field.table, err)
			}
			if len(columns) == 0 {
				return fmt.Errorf("schema %d is missing table %s", version, field.table)
			}
			columnsByTable[field.table] = columns
		}
		present := false
		for _, column := range columns {
			if strings.EqualFold(column, field.column) {
				present = true
				break
			}
		}
		if present != field.present {
			return fmt.Errorf("schema %d disagrees with %s.%s; inspect interrupted DDL before retrying", version, field.table, field.column)
		}
	}
	if version >= 15 {
		for _, query := range []string{
			"SELECT id,owner_id,scope_type,scope_id,content_markdown,version,updated_by,created_at,updated_at FROM ops_contexts WHERE 1=0",
			"SELECT id,owner_id,context_id,scope_type,scope_id,content_markdown,version,updated_by,created_at FROM ops_context_revisions WHERE 1=0",
			"SELECT id,owner_id,scope_type,scope_id,base_version,proposed_content,diff,reason,proposed_by,status,created_at,updated_at FROM ops_context_proposals WHERE 1=0",
		} {
			rows, err := db.QueryContext(ctx, query)
			if err != nil {
				return fmt.Errorf("schema %d has incomplete operations context tables: %w", version, err)
			}
			if err := rows.Close(); err != nil {
				return err
			}
		}
	}
	var err error
	var count int
	switch driver {
	case "sqlite":
		err = db.QueryRowContext(ctx, "SELECT count(*) FROM pragma_table_info('grants') WHERE name='purpose'").Scan(&count)
	case "postgres":
		err = db.QueryRowContext(ctx, "SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND table_name='grants' AND column_name='purpose'").Scan(&count)
	case "mysql":
		err = db.QueryRowContext(ctx, "SELECT count(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='grants' AND column_name='purpose'").Scan(&count)
	}
	if err != nil {
		return err
	}
	if count != 1 {
		return fmt.Errorf("schema %d disagrees with grants.purpose; inspect interrupted DDL before retrying", version)
	}
	var kind, nullable, defaultValue string
	if driver == "sqlite" {
		var notNull int
		err = db.QueryRowContext(ctx, `SELECT type,"notnull",dflt_value FROM pragma_table_info('grants') WHERE name='purpose'`).Scan(&kind, &notNull, &defaultValue)
		if notNull == 1 {
			nullable = "NO"
		}
		if strings.EqualFold(kind, "varchar(16)") {
			kind = "varchar"
		}
	} else {
		query := "SELECT data_type,is_nullable,column_default,character_maximum_length FROM information_schema.columns WHERE table_schema="
		if driver == "postgres" {
			query += "'public'"
		} else {
			query += "DATABASE()"
		}
		query += " AND table_name='grants' AND column_name='purpose'"
		var length int
		err = db.QueryRowContext(ctx, query).Scan(&kind, &nullable, &defaultValue, &length)
		if err != nil {
			return err
		}
		if length != 16 {
			return fmt.Errorf("grants.purpose has an unexpected length")
		}
		if kind == "character varying" {
			kind = "varchar"
		}
	}
	if err != nil {
		return err
	}
	defaultValue = strings.Trim(strings.Split(defaultValue, "::")[0], "'\"")
	if strings.ToLower(kind) != "varchar" || nullable != "NO" || defaultValue != "share" {
		return fmt.Errorf("grants.purpose does not match schema %d", version)
	}
	if err := checkOperationActorNullability(ctx, db, driver, version); err != nil {
		return err
	}
	var expiryRequired bool
	var expiryQuery string
	switch driver {
	case "sqlite":
		expiryQuery = `SELECT "notnull" FROM pragma_table_info('automation_tokens') WHERE name='expires_at'`
	case "postgres":
		expiryQuery = "SELECT is_nullable = 'NO' FROM information_schema.columns WHERE table_schema='public' AND table_name='automation_tokens' AND column_name='expires_at'"
	case "mysql":
		expiryQuery = "SELECT is_nullable = 'NO' FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='automation_tokens' AND column_name='expires_at'"
	}
	if err := db.QueryRowContext(ctx, expiryQuery).Scan(&expiryRequired); err != nil {
		return err
	}
	if expiryRequired != (version < 17) {
		return fmt.Errorf("schema %d disagrees with automation_tokens.expires_at NOT NULL=%t; inspect interrupted DDL before retrying", version, expiryRequired)
	}
	if driver == "mysql" && version >= 9 {
		var columns int
		err := db.QueryRowContext(ctx, `SELECT COUNT(*) FROM information_schema.tables t
			JOIN information_schema.columns c USING (table_schema, table_name)
			WHERE t.table_schema = DATABASE() AND t.engine = 'InnoDB' AND t.table_collation = 'utf8mb4_bin'
			AND EXISTS (SELECT 1 FROM information_schema.key_column_usage k JOIN information_schema.referential_constraints r
				USING (constraint_schema, table_name, constraint_name)
				WHERE k.table_schema = DATABASE() AND k.table_name = 'operation_resources' AND k.column_name = 'record_id'
				AND k.referenced_table_schema = DATABASE() AND k.referenced_table_name = 'operation_records'
				AND k.referenced_column_name = 'id' AND r.delete_rule = 'CASCADE')
			AND c.collation_name = 'utf8mb4_bin' AND (
				(t.table_name = 'operation_resources' AND c.column_name IN ('record_id','server_id','name')) OR
				(t.table_name = 'activity_coverage' AND c.column_name = 'id'))`).Scan(&columns)
		if err != nil {
			return err
		}
		if columns != 4 {
			return fmt.Errorf("schema %d requires InnoDB and utf8mb4_bin on operation_resources and activity_coverage, including their character columns, and a cascading record_id foreign key", version)
		}
	}
	return nil
}

// Version 8 changes constraints, not column presence. Check them separately so
// an interrupted MySQL ALTER cannot masquerade as the recorded source schema.
func checkOperationActorNullability(ctx context.Context, db *sql.DB, driver string, version int64) error {
	var query string
	switch driver {
	case "sqlite":
		query = `SELECT name, "notnull" FROM pragma_table_info('operation_records') WHERE name`
	case "postgres":
		query = "SELECT column_name, is_nullable = 'NO' FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'operation_records' AND column_name"
	case "mysql":
		query = "SELECT column_name, is_nullable = 'NO' FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'operation_records' AND column_name"
	default:
		return fmt.Errorf("unsupported database driver %q", driver)
	}
	query += " IN ('actor_kind', 'actor_id', 'actor_session_id', 'actor_grant_id')"
	rows, err := db.QueryContext(ctx, query)
	if err != nil {
		return err
	}
	defer rows.Close()
	count := 0
	for rows.Next() {
		var column string
		var notNull bool
		if err := rows.Scan(&column, &notNull); err != nil {
			return err
		}
		if notNull != (version >= 8) {
			return fmt.Errorf("schema %d disagrees with operation_records.%s NOT NULL=%t; inspect interrupted DDL before retrying", version, column, notNull)
		}
		count++
	}
	if err := rows.Err(); err != nil {
		return err
	}
	if count != 4 {
		return fmt.Errorf("schema %d has incomplete operation_records actor columns: found %d, expected 4", version, count)
	}
	return nil
}
