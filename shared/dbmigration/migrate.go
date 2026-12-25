// Package dbmigration initializes a host-owned schema in an empty database.
package dbmigration

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"io/fs"

	"github.com/pressly/goose/v3"
)

// Definition belongs to the executable that owns the database.
// Files contains only this driver's initialization scripts at its root.
type Definition struct {
	Files   fs.FS
	Version int64
}

func provider(db *sql.DB, driver string, schema Definition) (*goose.Provider, error) {
	if schema.Files == nil || schema.Version < 1 {
		return nil, errors.New("invalid schema definition")
	}
	if driver != "sqlite" && driver != "postgres" && driver != "mysql" {
		return nil, errors.New("invalid migration driver")
	}

	dialect := goose.Dialect(driver)
	if driver == "sqlite" {
		dialect = goose.DialectSQLite3
	}
	return goose.NewProvider(dialect, db, schema.Files, goose.WithDisableGlobalRegistry(true))
}

// Version is read-only; it never creates a version table in an existing database.
// Return the highest applied version, as the Goose provider does, rather than
// letting a later low-version row hide existing higher migrations.
func Version(ctx context.Context, db *sql.DB, driver string) (int64, error) {
	names, err := Tables(ctx, db, driver)
	if err != nil {
		return 0, err
	}
	found := false
	for _, name := range names {
		if name == "goose_db_version" {
			found = true
		}
	}
	if !found {
		if len(names) != 0 {
			return 0, errors.New("database is not empty and has no schema version; initialize a new empty database")
		}
		return 0, nil
	}
	rows, err := db.QueryContext(ctx, "SELECT version_id,is_applied FROM goose_db_version ORDER BY id DESC")
	if err != nil {
		return 0, err
	}
	defer rows.Close()
	seen := map[int64]bool{}
	var current int64
	for rows.Next() {
		var version int64
		var applied bool
		if err := rows.Scan(&version, &applied); err != nil {
			return 0, err
		}
		if seen[version] {
			continue
		}
		seen[version] = true
		if applied && version > current {
			current = version
		}
	}
	return current, rows.Err()
}

func Tables(ctx context.Context, db *sql.DB, driver string) ([]string, error) {
	query := ""
	switch driver {
	case "sqlite":
		query = "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"
	case "postgres":
		query = "SELECT tablename FROM pg_tables WHERE schemaname='public'"
	case "mysql":
		query = "SELECT table_name FROM information_schema.tables WHERE table_schema=DATABASE() AND table_type='BASE TABLE'"
	default:
		return nil, errors.New("unsupported database driver")
	}
	return queryNames(ctx, db, query)
}

// Columns reads metadata with a stable result type. PostgreSQL cannot reuse a
// cached SELECT * plan after a migration adds or removes a column.
func Columns(ctx context.Context, db *sql.DB, driver, table string) ([]string, error) {
	var query string
	switch driver {
	case "sqlite":
		query = "SELECT name FROM pragma_table_info(?) ORDER BY cid"
	case "postgres":
		query = "SELECT column_name FROM information_schema.columns WHERE table_catalog = current_database() AND table_schema = 'public' AND table_name = $1 ORDER BY ordinal_position"
	case "mysql":
		query = "SELECT column_name FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = ? ORDER BY ordinal_position"
	default:
		return nil, errors.New("unsupported database driver")
	}
	return queryNames(ctx, db, query, table)
}

func queryNames(ctx context.Context, db *sql.DB, query string, args ...any) ([]string, error) {
	rows, err := db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var names []string
	for rows.Next() {
		var name string
		if err := rows.Scan(&name); err != nil {
			return nil, err
		}
		names = append(names, name)
	}
	return names, rows.Err()
}

// Start initializes an empty installation and rejects unsupported database versions.
func Start(ctx context.Context, db *sql.DB, driver string, schema Definition) error {
	if schema.Files == nil || schema.Version < 1 {
		return errors.New("invalid schema definition")
	}
	version, err := Version(ctx, db, driver)
	if err != nil {
		return err
	}
	if version == 0 {
		return Initialize(ctx, db, driver, schema)
	}
	if version != schema.Version {
		return fmt.Errorf("database version %d is not supported; initialize an empty database with schema %d", version, schema.Version)
	}
	return nil
}

// Initialize must be called while the instance lock is held and application services are stopped.
func Initialize(ctx context.Context, db *sql.DB, driver string, schema Definition) error {
	version, err := Version(ctx, db, driver)
	if err != nil {
		return err
	}
	if version != 0 {
		return fmt.Errorf("database version %d is not supported; only empty databases can be initialized", version)
	}
	p, err := provider(db, driver, schema)
	if err != nil {
		return err
	}
	_, err = p.Up(ctx)
	if err != nil {
		return err
	}
	installed, err := Version(ctx, db, driver)
	if err != nil {
		return err
	}
	if installed != schema.Version {
		return fmt.Errorf("schema initialized at version %d, expected %d", installed, schema.Version)
	}
	return nil
}
