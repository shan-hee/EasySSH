package main

import (
	"context"
	"fmt"
	"log"
	"time"

	"github.com/easyssh/server/internal/api/routes"
	"github.com/easyssh/server/internal/domain/localdata"
	"github.com/easyssh/server/internal/infra/config"
	"github.com/easyssh/server/internal/pkg/geoip"
	"github.com/easyssh/server/internal/platform"
	"github.com/easyssh/shared/instanceactivation"
	"github.com/easyssh/shared/instancebackup"
	"github.com/easyssh/shared/secretcrypto"
	"gorm.io/gorm"
)

// host contains process-level resources shared by the composition root. Only cmd/api owns these
// dependencies; the HTTP package receives handlers and policy inputs, never
// the container. Groups are populated in order so failures can be unwound.
type host struct {
	config   *config.Config
	db       *gorm.DB
	info     platform.RuntimeInfo
	launcher *instanceactivation.Client
	cipher   *crypto.Encryptor
}

type application struct {
	host
	geo       *geoip.Client
	settings  configuration
	identity  identityServices
	workspace workspaceServices
	tasks     taskServices
	files     fileServices
	assistant assistantServices
	history   *instancebackup.History
	handlers  routes.Handlers
}

func (app *application) compose(ctx context.Context) error {
	geo := geoip.NewClient()
	app.geo = geo
	if info, err := geo.LoadMMDB(localdata.GeoIPFilePath(app.info.DataDir)); err == nil {
		log.Printf("[GeoIP] loaded local MMDB database: %s", info.DatabaseType)
	}
	if err := app.settings.load(ctx, app.db, app.cipher); err != nil {
		return err
	}
	if err := app.identity.configure(ctx, app.db, app.cipher, geo, &app.settings); err != nil {
		return err
	}
	if err := app.workspace.open(ctx, app.db, app.cipher, app.info.DataDir, geo, &app.identity); err != nil {
		return err
	}
	if err := app.tasks.configure(ctx, app.host, geo, &app.identity, &app.workspace, &app.settings); err != nil {
		return err
	}
	if err := app.files.configure(app.host, &app.identity, &app.workspace, &app.tasks, &app.settings); err != nil {
		return err
	}
	if err := app.assistant.configure(ctx, app.host, &app.identity, &app.workspace, &app.tasks, &app.files, &app.settings); err != nil {
		return err
	}
	var err error
	app.history, err = newInstanceHistory(app.config, app.db, func(capture func() error) error {
		return app.files.transfers.SnapshotStorage(func() error { return app.workspace.content.WithExclusiveStorage(capture) })
	})
	if err != nil {
		return fmt.Errorf("initialize backup history: %w", err)
	}
	return app.mountHandlers()
}

// close also runs after partial initialization. Stop producers before their
// consumers and release storage only once the workers have joined.
func (app *application) close() {
	if app.history != nil {
		app.history.Cancel()
	}
	if app.assistant.bridge != nil {
		app.assistant.bridge.Stop()
	}
	if app.assistant.runtime != nil {
		stopWorker("AI runtime", app.assistant.runtime.Stop)
	}
	if app.tasks.localData != nil {
		app.tasks.localData.Stop()
	}
	if app.tasks.retention != nil {
		app.tasks.retention.Stop()
	}
	if app.tasks.scheduler != nil {
		app.tasks.scheduler.Stop()
	}
	if app.tasks.queue != nil {
		app.tasks.queue.Stop()
	}
	if app.tasks.executor != nil {
		stopWorker("task executor", app.tasks.executor.Stop)
	}
	if app.files.transfers != nil {
		stopWorker("transfers", app.files.transfers.Stop)
	}
	if app.tasks.docker != nil {
		stopWorker("Docker", app.tasks.docker.Stop)
	}
	if app.tasks.inbox != nil {
		app.tasks.inbox.Stop()
	}
	if app.identity.runtime != nil {
		app.identity.runtime.Close()
	}
	if app.files.sftp != nil {
		app.files.sftp.Close()
	}
	if app.workspace.monitors != nil {
		app.workspace.monitors.Close()
	}
	if app.workspace.sessions != nil {
		app.workspace.sessions.CloseAll()
	}
	if app.history != nil {
		app.history.Close()
	}
	if app.workspace.content != nil {
		if err := app.workspace.content.Close(); err != nil {
			log.Printf("close content: %v", err)
		}
	}
	if app.geo != nil {
		if err := app.geo.Close(); err != nil {
			log.Printf("close geoip: %v", err)
		}
	}
}

func stopWorker(name string, stop func(context.Context) error) {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	if err := stop(ctx); err != nil {
		log.Printf("%s shutdown incomplete: %v", name, err)
	}
}
