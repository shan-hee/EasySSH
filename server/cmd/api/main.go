package main

import (
	"context"
	"fmt"
	"log"
	"log/slog"
	"os"
	"os/signal"
	"strings"
	"syscall"

	"github.com/easyssh/server/internal/api/rest"
	"github.com/easyssh/server/internal/infra/config"
	"github.com/easyssh/server/internal/infra/db"
	"github.com/easyssh/server/internal/platform"
	"github.com/easyssh/shared/instanceactivation"
	"github.com/easyssh/shared/instancebackup"
	"github.com/easyssh/shared/secretcrypto"
	"github.com/gin-gonic/gin"
	"github.com/joho/godotenv"
)

func main() {
	if err := run(os.Args[1:]); err != nil {
		log.Print(err)
		os.Exit(1)
	}
}

// Only main terminates the process: every other startup path unwinds its defers.
func run(args []string) error {
	if len(args) > 0 && args[0] == "maintenance" {
		return runMaintenance(args[1:])
	}
	// 加载根目录的 .env 文件
	if err := godotenv.Load("../.env"); err != nil {
		log.Printf("⚠️ Warning: .env file not found, using environment variables")
	}

	// 加载配置
	cfg, err := config.Load()
	if err != nil {
		return fmt.Errorf("load config: %w", err)
	}
	if handled, err := runInstanceLauncher(cfg); handled {
		return err
	}
	configureLogging(cfg.Server.Env)
	if cfg.Server.Env == "production" {
		gin.SetMode(gin.ReleaseMode)
	}
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	return runInstance(ctx, cfg, instanceactivation.FromEnvironment())
}

func runInstance(ctx context.Context, cfg *config.Config, launcher *instanceactivation.Client) error {
	instanceLock, err := instancebackup.Lock(maintenanceDataDir(cfg))
	if err != nil {
		return err
	}
	defer instanceLock.Close()
	runtimeInfo := platform.NewRuntimeInfo(platform.RuntimeOptions{
		DataDir: maintenanceDataDir(cfg),
		Version: readAppVersion(),
	})

	// Reserve one connection for the instance advisory lock.
	if cfg.Database.Driver != "sqlite" && cfg.Database.MaxOpenConns < 2 {
		cfg.Database.MaxOpenConns = 2
	}
	// 初始化数据库
	database, err := db.NewDB(&cfg.Database)
	if err != nil {
		return fmt.Errorf("❌ Failed to connect to database: %w", err)
	}
	defer db.Close(database)

	sqlDB, err := database.DB()
	if err != nil {
		return err
	}
	releaseDatabase, err := instancebackup.DatabaseLock(ctx, sqlDB, cfg.Database.Driver)
	if err != nil {
		return err
	}
	defer releaseDatabase()
	if err := startDatabase(cfg, database, launcher, migrationOptions{}); err != nil {
		return fmt.Errorf("Failed to initialize database: %w", err)
	}

	// 统一加密器（用于所有需要再次使用的敏感凭据）
	encryptor, err := crypto.NewEncryptor(cfg.Server.EncryptionKey)
	if err != nil {
		return fmt.Errorf("❌ Failed to create encryptor: %w", err)
	}
	if launcher != nil {
		if err := rest.VerifyStoredCredentials(ctx, database, encryptor); err != nil {
			return err
		}
	}

	app := &application{host: host{config: cfg, db: database, info: runtimeInfo, launcher: launcher, cipher: encryptor}}
	defer app.close()
	if err := app.compose(ctx); err != nil {
		return fmt.Errorf("initialize EasySSH: %w", err)
	}
	router, err := app.router()
	if err != nil {
		return fmt.Errorf("initialize router: %w", err)
	}
	return app.serve(ctx, router)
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
