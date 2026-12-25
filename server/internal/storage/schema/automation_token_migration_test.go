package schema_test

import (
	"context"
	"testing"
	"time"

	"github.com/easyssh/server/internal/storage/schema"
	"github.com/pressly/goose/v3"
)

func TestAutomationTokenValidityMigration(t *testing.T) {
	for _, driver := range []string{"sqlite", "postgres", "mysql"} {
		t.Run(driver, func(t *testing.T) {
			testAutomationTokenValidityMigration(t, driver)
		})
	}
}

func testAutomationTokenValidityMigration(t *testing.T, driver string) {
	ctx, cancel := context.WithTimeout(t.Context(), 2*time.Minute)
	defer cancel()
	db := newSchemaDatabase(t, ctx, driver)
	// Reuse the same connection across DDL to exercise cached PostgreSQL plans.
	db.SetMaxOpenConns(1)
	dialect := goose.Dialect(driver)
	if driver == "sqlite" {
		dialect = goose.DialectSQLite3
	}
	definition, err := schema.Definition(driver)
	if err != nil {
		t.Fatal(err)
	}
	provider, err := goose.NewProvider(dialect, db, definition.Files, goose.WithDisableGlobalRegistry(true))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := provider.UpTo(ctx, 15); err != nil {
		t.Fatal(err)
	}
	if err := schema.CheckUpgradeSource(ctx, db, driver, 15); err != nil {
		t.Fatal(err)
	}
	for _, stmt := range []string{
		"INSERT INTO grants (id,public_id,secret_hash,name,version,default_content,max_sessions,max_connections,created_at,updated_at) VALUES ('g','public','hash','grant',1,'files',1,1,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",
		"INSERT INTO automation_tokens (session_id,name,grant_id,grant_version,token_hash,token_cipher,created_at,last_seen_at,expires_at) VALUES ('t','old','g',1,'hash','cipher',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,'2030-01-01 00:00:00')",
	} {
		if _, err := db.ExecContext(ctx, stmt); err != nil {
			t.Fatal(err)
		}
	}
	roundTrip := func(target int64, tokenQuery string) {
		t.Helper()
		for _, version := range []int64{target, target - 1, target} {
			var err error
			if version == target {
				_, err = provider.UpTo(ctx, version)
			} else {
				_, err = provider.DownTo(ctx, version)
			}
			if err != nil {
				t.Fatal(err)
			}
			if err := schema.CheckUpgradeSource(ctx, db, driver, version); err != nil {
				t.Fatal(err)
			}
			var count int
			if err := db.QueryRowContext(ctx, tokenQuery).Scan(&count); err != nil || count != 1 {
				t.Fatalf("lost token data at schema %d: %v", version, err)
			}
		}
	}
	const originalToken = `SELECT COUNT(*) FROM automation_tokens
		WHERE session_id='t' AND token_hash='hash' AND token_cipher='cipher'
		AND expires_at='2030-01-01 00:00:00'`
	roundTrip(16, originalToken)
	if _, err := db.ExecContext(ctx, "UPDATE automation_tokens SET starts_at='2029-01-01 00:00:00' WHERE session_id='t'"); err != nil {
		t.Fatal(err)
	}
	if _, err := provider.DownTo(ctx, 15); err == nil {
		t.Fatal("rollback discarded a token activation time")
	}
	roundTrip(17, originalToken+` AND starts_at='2029-01-01 00:00:00'`)
	if schema.CheckUpgradeSource(ctx, db, driver, 16) == nil {
		t.Fatal("accepted a mismatched token expiry constraint")
	}
	if _, err := db.ExecContext(ctx, "UPDATE automation_tokens SET expires_at=NULL WHERE session_id='t'"); err != nil {
		t.Fatal(err)
	}
	if _, err := provider.DownTo(ctx, 16); err == nil {
		t.Fatal("rollback lost a long-lived token")
	}
	if err := schema.CheckUpgradeSource(ctx, db, driver, 17); err != nil {
		t.Fatal(err)
	}
	var count int
	if err := db.QueryRowContext(ctx, "SELECT COUNT(*) FROM automation_tokens WHERE session_id='t' AND expires_at IS NULL").Scan(&count); err != nil || count != 1 {
		t.Fatalf("rollback changed token expiry: %v", err)
	}
}
