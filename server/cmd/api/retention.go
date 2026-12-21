package main

import (
	"context"
	"time"

	"github.com/easyssh/server/internal/domain/content"
	"github.com/easyssh/server/internal/domain/datasync"
	"github.com/easyssh/server/internal/domain/operationrecord"
	"github.com/easyssh/server/internal/domain/recyclebin"
	"github.com/easyssh/server/internal/domain/retention"
	"github.com/easyssh/server/internal/domain/script"
	"github.com/easyssh/server/internal/domain/server"
	"github.com/easyssh/server/internal/domain/systemconfig"
	"github.com/easyssh/server/internal/domain/taskcenter"
	"gorm.io/gorm"
)

func newRecycleBin(database *gorm.DB, contentService *content.Service) *recyclebin.Service {
	return &recyclebin.Service{DB: database, Restorers: map[string]recyclebin.Restorer{
		recyclebin.KindServer:    server.RestoreArchived,
		recyclebin.KindScript:    script.RestoreArchived,
		recyclebin.KindAISession: (&datasync.Service{Content: contentService}).RestoreSession,
	}, Wrap: func(kind string, run func() error) error {
		// Conversation bodies are files; writing them excludes backup and cleanup.
		if kind == recyclebin.KindAISession {
			return contentService.WithStorage(run)
		}
		return run()
	}}
}

func newRetention(database *gorm.DB, contentService *content.Service, systemConfigService systemconfig.Service,
	recycleBinService *recyclebin.Service, taskCenterService taskcenter.Service, operationRecordService operationrecord.Service) *retention.Service {
	// The only place that deletes finished records by age.
	return &retention.Service{
		Policy: func(ctx context.Context) (retention.Policy, error) {
			current, err := systemConfigService.Get(ctx)
			if err != nil {
				return retention.Policy{}, err
			}
			return retention.Policy{TaskDays: current.TaskRetentionDays, LogDays: current.LogRetentionDays, DeletedDays: current.DeletedRetentionDays}, nil
		},
		Deleted: func(ctx context.Context, before time.Time) (int64, error) {
			n, err := recycleBinService.Purge(ctx, before)
			if err != nil {
				return n, err
			}
			return n, contentService.WithExclusiveStorage(func() error {
				return datasync.PruneSessionHistory(database.WithContext(ctx), before)
			})
		},
		Tasks: func(ctx context.Context, before time.Time) (int64, error) {
			result, err := taskCenterService.CleanupBefore(ctx, before)
			if err != nil {
				return 0, err
			}
			return result.DeletedCount, nil
		},
		Logs: func(ctx context.Context, before time.Time) (int64, error) {
			return operationRecordService.DeleteOld(ctx, before, "")
		},
		Content: contentService.Cleanup,
	}
}
