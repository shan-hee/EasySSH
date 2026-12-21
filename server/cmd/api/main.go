package main

import (
	"context"
	"fmt"
	"log"
	"log/slog"
	"os"
	"strings"

	"github.com/easyssh/server/internal/infra/config"
	"github.com/easyssh/server/internal/infra/db"
	"github.com/easyssh/shared/instanceactivation"
	"github.com/easyssh/shared/instancebackup"
	"github.com/gin-gonic/gin"
	"github.com/joho/godotenv"
)

func main() {
	if err := run(os.Args[1:]); err != nil {
		log.Fatal(err)
	}
}

// Return errors instead of exiting inside startup: instance locks and the
// database must be released even if candidate initialization fails.
func run(args []string) error {
	if len(args) > 0 && args[0] == "maintenance" {
		return runMaintenance(args[1:])
	}

	if err := godotenv.Load("../.env"); err != nil {
		log.Printf("⚠️ Warning: .env file not found, using environment variables")
	}

	cfg, err := config.Load()
	if err != nil {
		return fmt.Errorf("load config: %w", err)
	}
	if handled, err := runInstanceLauncher(cfg); handled {
		return err
	}
	launcher := instanceactivation.FromEnvironment()
	configureLogging(cfg.Server.Env)
	instanceLock, err := instancebackup.Lock(maintenanceDataDir(cfg))
	if err != nil {
		return err
	}
	defer instanceLock.Close()

	if cfg.Server.Env == "production" {
		gin.SetMode(gin.ReleaseMode)
	}

	// Reserve one connection for the instance advisory lock.
	if cfg.Database.Driver != "sqlite" && cfg.Database.MaxOpenConns < 2 {
		cfg.Database.MaxOpenConns = 2
	}
	database, err := db.NewDB(&cfg.Database)
	if err != nil {
		return fmt.Errorf("connect to database: %w", err)
	}
	defer db.Close(database)

	sqlDB, err := database.DB()
	if err != nil {
		return err
	}
	releaseDatabase, err := instancebackup.DatabaseLock(context.Background(), sqlDB, cfg.Database.Driver)
	if err != nil {
		return err
	}
	defer releaseDatabase()
	if err := startDatabase(cfg, database, launcher, migrationOptions{}); err != nil {
		return fmt.Errorf("initialize database: %w", err)
	}

	return runApplication(cfg, database, launcher, sqlDB.PingContext)
}

func configureLogging(environment string) {
	level := slog.LevelInfo
	if environment == "development" {
		level = slog.LevelDebug
	}

	options := &slog.HandlerOptions{Level: level}
	var handler slog.Handler = slog.NewTextHandler(os.Stdout, options)
	if environment == "production" {
		handler = slog.NewJSONHandler(os.Stdout, options)
	}
	slog.SetDefault(slog.New(handler))
	slog.SetLogLoggerLevel(level)
}

// appVersion is injected at build time from the vX.Y.Z tag: -ldflags "-X main.appVersion=...".
var appVersion string

func readAppVersion() string {
	if version := strings.TrimPrefix(appVersion, "v"); version != "" {
		return version
	}
	return "dev"
}
