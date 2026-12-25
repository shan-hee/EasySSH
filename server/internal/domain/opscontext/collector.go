package opscontext

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/easyssh/server/internal/access"
	"github.com/easyssh/server/internal/domain/jobqueue"
	"github.com/easyssh/server/internal/domain/realtime"
	serverdomain "github.com/easyssh/server/internal/domain/server"
	sshDomain "github.com/easyssh/server/internal/domain/ssh"
	"github.com/easyssh/server/internal/domain/taskcenter"
	"github.com/easyssh/shared/protocol"
	crypto "github.com/easyssh/shared/secretcrypto"
	"github.com/easyssh/shared/sshutil"
	"github.com/google/uuid"
	"gorm.io/gorm"
)

const (
	CollectionJobKind   = "ops_context.collect"
	CollectionTaskType  = "ops_context_collect"
	CollectionSource    = "ops_context_collection"
	CollectionManual    = "manual"
	CollectionFirstOpen = "first_successful_connection"
)

type CollectionPayload struct {
	TaskRunID uuid.UUID `json:"task_run_id"`
	ServerID  uuid.UUID `json:"server_id"`
	Trigger   string    `json:"trigger"`
}

type CollectionService struct {
	db            *gorm.DB
	contexts      *Service
	tasks         taskcenter.Service
	queue         jobqueue.Enqueuer
	servers       serverdomain.Service
	encryptor     *crypto.Encryptor
	hostKeyPolicy sshutil.HostKeyPolicy
	events        *realtime.Hub
}

func NewCollectionService(db *gorm.DB, contexts *Service, tasks taskcenter.Service, queue jobqueue.Enqueuer, servers serverdomain.Service, encryptor *crypto.Encryptor, hostKeyPolicy sshutil.HostKeyPolicy, events *realtime.Hub) *CollectionService {
	return &CollectionService{db: db, contexts: contexts, tasks: tasks, queue: queue, servers: servers, encryptor: encryptor, hostKeyPolicy: hostKeyPolicy, events: events}
}

// Enqueue creates a durable task before handing work to the queue. The task
// remains the recovery source if the realtime notification or queue wake-up is
// lost.
func (s *CollectionService) Enqueue(ctx context.Context, serverID uuid.UUID, trigger string) (*taskcenter.TaskRun, error) {
	if s == nil || s.tasks == nil || s.queue == nil || s.servers == nil {
		return nil, errors.New("operations context collection is unavailable")
	}
	if serverID == uuid.Nil {
		return nil, ErrInvalidScope
	}
	scope := access.Current(ctx)
	if err := scope.RequireOwner(ctx, protocol.ResourcesManage); err != nil {
		return nil, err
	}
	if _, err := s.servers.GetByID(ctx, scope, serverID); err != nil {
		return nil, err
	}

	var existing taskcenter.TaskRun
	query := s.db.WithContext(ctx).Where("actor_kind = ? AND actor_id = ? AND task_type = ? AND server_id = ?", scope.Actor().Kind, scope.Actor().ID, CollectionTaskType, serverID)
	statuses := []taskcenter.Status{taskcenter.StatusQueued, taskcenter.StatusRunning}
	if trigger == CollectionFirstOpen {
		statuses = append(statuses, taskcenter.StatusSucceeded)
	}
	query = query.Where("status IN ?", statuses)
	if err := query.Order("created_at DESC").First(&existing).Error; err == nil {
		return &existing, nil
	} else if !errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, err
	}

	run := &taskcenter.TaskRun{
		ID:          uuid.New(),
		Actor:       scope.Actor(),
		SourceType:  CollectionSource,
		SourceID:    serverID.String(),
		TaskType:    CollectionTaskType,
		Title:       "采集运维事实",
		Description: "只读采集服务器机器事实并生成待核实内容",
		TriggerType: taskcenter.TriggerSystem,
		Runner:      "server",
		Status:      taskcenter.StatusQueued,
		ServerID:    &serverID,
		TotalCount:  1,
		Cancelable:  false,
		Retryable:   true,
		PayloadJSON: mustJSON(CollectionPayload{TaskRunID: uuid.Nil, ServerID: serverID, Trigger: trigger}),
	}
	if trigger == CollectionManual {
		run.TriggerType = taskcenter.TriggerManual
	}
	if err := s.tasks.Create(ctx, run); err != nil {
		return nil, err
	}
	payload := CollectionPayload{TaskRunID: run.ID, ServerID: serverID, Trigger: trigger}
	run.PayloadJSON = mustJSON(payload)
	if err := s.db.WithContext(ctx).Model(&taskcenter.TaskRun{}).Where("id = ?", run.ID).Update("payload_json", run.PayloadJSON).Error; err != nil {
		_ = s.tasks.Complete(context.WithoutCancel(ctx), run.ID, taskcenter.StatusFailed, "", "queue_unavailable", err.Error(), 0, 1)
		return nil, err
	}
	if _, err := s.queue.Enqueue(ctx, CollectionJobKind, "task_run", run.ID.String(), payload, jobqueue.EnqueueOptions{MaxAttempts: 3}); err != nil {
		_ = s.tasks.Complete(context.WithoutCancel(ctx), run.ID, taskcenter.StatusFailed, "", "queue_unavailable", err.Error(), 0, 1)
		return nil, err
	}
	s.publish(run, "ops_context.collection.queued", "queued", trigger)
	return run, nil
}

func (s *CollectionService) HandleQueueJob(ctx context.Context, job *jobqueue.Job) error {
	if job == nil || job.Kind != CollectionJobKind || job.SourceType != "task_run" || !job.Actor.Valid() {
		return access.ErrForbidden
	}
	var payload CollectionPayload
	if err := json.Unmarshal([]byte(job.PayloadJSON), &payload); err != nil || payload.TaskRunID == uuid.Nil || payload.ServerID == uuid.Nil || job.SourceID != payload.TaskRunID.String() {
		return access.ErrForbidden
	}
	if access.Current(ctx).Actor() != job.Actor {
		return access.ErrForbidden
	}
	run, err := s.tasks.Get(ctx, payload.TaskRunID)
	if err != nil {
		return err
	}
	if run.Actor != job.Actor || run.SourceType != CollectionSource || run.TaskType != CollectionTaskType || run.ServerID == nil || *run.ServerID != payload.ServerID {
		return access.ErrForbidden
	}
	if taskcenter.IsTerminalStatus(run.Status) {
		return nil
	}
	if err := s.tasks.Start(ctx, run.ID, "connecting"); err != nil {
		return err
	}
	s.publish(run, "ops_context.collection.started", "connecting", payload.Trigger)
	ctx, cancel := context.WithTimeout(ctx, 2*time.Minute)
	defer cancel()
	if err := s.tasks.UpdateProgress(ctx, run.ID, 25, "connecting", `{"state":"connecting"}`, 0, 0); err != nil {
		return err
	}
	srv, err := s.servers.GetByID(ctx, access.Current(ctx), payload.ServerID)
	if err != nil {
		return s.fail(ctx, run.ID, "server_unavailable", err)
	}
	if s.hostKeyPolicy == nil || s.encryptor == nil {
		return s.fail(ctx, run.ID, "collector_unavailable", errors.New("SSH collector dependencies are unavailable"))
	}
	client, err := sshDomain.NewClient(ctx, srv, s.encryptor, s.hostKeyPolicy)
	if err != nil {
		return s.fail(ctx, run.ID, "client_creation_failed", err)
	}
	defer client.Close()
	if err := client.ConnectContext(ctx, srv.Host, srv.Port); err != nil {
		return s.fail(ctx, run.ID, "connection_failed", err)
	}
	if err := s.tasks.UpdateProgress(ctx, run.ID, 60, "collecting", `{"state":"collecting"}`, 0, 0); err != nil {
		return err
	}
	facts, err := collectFacts(ctx, client)
	if err != nil {
		return s.fail(ctx, run.ID, "collection_failed", err)
	}
	if err := s.tasks.UpdateProgress(ctx, run.ID, 85, "comparing", `{"state":"comparing"}`, 0, 0); err != nil {
		return err
	}
	proposal, err := s.createProposal(ctx, payload.ServerID, facts)
	if err != nil {
		return s.fail(ctx, run.ID, "proposal_failed", err)
	}
	result, _ := json.Marshal(map[string]any{"facts": facts, "proposal_id": proposal})
	if err := s.tasks.Complete(ctx, run.ID, taskcenter.StatusSucceeded, string(result), "", "", 1, 0); err != nil {
		return err
	}
	if proposal != "" {
		s.publish(run, "ops_context.collection.needs_review", "needs_review", payload.Trigger)
	} else {
		s.publish(run, "ops_context.collection.succeeded", "succeeded", payload.Trigger)
	}
	return nil
}

func (s *CollectionService) RejectQueueJob(ctx context.Context, job *jobqueue.Job, reason error) error {
	if job == nil {
		return nil
	}
	var payload CollectionPayload
	if err := json.Unmarshal([]byte(job.PayloadJSON), &payload); err != nil || payload.TaskRunID == uuid.Nil {
		return nil
	}
	message := "queue access rejected"
	if reason != nil {
		message = reason.Error()
	}
	return s.tasks.Complete(context.WithoutCancel(ctx), payload.TaskRunID, taskcenter.StatusFailed, "", "access_rejected", message, 0, 1)
}

func (s *CollectionService) fail(ctx context.Context, id uuid.UUID, code string, err error) error {
	message := err.Error()
	_ = s.tasks.Complete(context.WithoutCancel(ctx), id, taskcenter.StatusFailed, "", code, message, 0, 1)
	if run, getErr := s.tasks.Get(context.WithoutCancel(ctx), id); getErr == nil {
		s.publish(run, "ops_context.collection.failed", "failed", code)
	}
	return err
}

func (s *CollectionService) publish(run *taskcenter.TaskRun, eventType, state, reason string) {
	if s.events == nil || run == nil {
		return
	}
	s.events.PublishLifecycle(run.Actor, eventType, "ops_context_collection", run.ID.String(), "", state, reason, 0, map[string]any{
		"task_id":   run.ID,
		"server_id": run.ServerID,
	})
}

func (s *CollectionService) createProposal(ctx context.Context, serverID uuid.UUID, facts string) (string, error) {
	ownerID, err := currentOwner(ctx)
	if err != nil {
		return "", err
	}
	current, err := s.contexts.Get(ctx, ScopeServer, serverID.String())
	baseVersion := int64(0)
	content := facts
	if err == nil {
		baseVersion = current.Version
		if strings.Contains(current.ContentMarkdown, facts) {
			return "", nil
		}
		content = strings.TrimRight(current.ContentMarkdown, "\n") + "\n\n" + facts
	} else if !errors.Is(err, ErrContextNotFound) {
		return "", err
	}
	var pending Proposal
	if err := s.db.WithContext(ctx).Where("owner_id = ? AND scope_type = ? AND scope_id = ? AND base_version = ? AND proposed_content = ? AND status = ?", ownerID, ScopeServer, serverID.String(), baseVersion, content, ProposalPending).First(&pending).Error; err == nil {
		return pending.ID.String(), nil
	} else if !errors.Is(err, gorm.ErrRecordNotFound) {
		return "", err
	}
	proposal, err := s.contexts.CreateProposal(ctx, ProposalInput{
		ScopeType:       ScopeServer,
		ScopeID:         serverID.String(),
		BaseVersion:     baseVersion,
		ProposedContent: content,
		Diff:            facts,
		Reason:          "SSH 自动采集的机器事实，请确认后写入运维档案",
	})
	if err != nil {
		return "", err
	}
	return proposal.ID.String(), nil
}

func collectFacts(ctx context.Context, client *sshDomain.Client) (string, error) {
	commands := []struct{ label, command string }{
		{"主机名", "hostname 2>/dev/null || true"},
		{"操作系统", "uname -srm 2>/dev/null || true"},
		{"CPU", "nproc 2>/dev/null || true"},
		{"内存", "awk '/MemTotal:/ {print $2 \" kB\"}' /proc/meminfo 2>/dev/null || true"},
		{"磁盘", "df -P -k / 2>/dev/null | tail -n 1 || true"},
	}
	var builder strings.Builder
	builder.WriteString("## 自动采集的机器事实\n")
	for _, item := range commands {
		output, err := client.ExecuteCommand(ctx, item.command)
		if err != nil {
			return "", fmt.Errorf("%s: %w", item.label, err)
		}
		value := strings.TrimSpace(output)
		if len(value) > 2048 {
			value = value[:2048]
		}
		builder.WriteString("- ")
		builder.WriteString(item.label)
		builder.WriteString("：")
		builder.WriteString(value)
		builder.WriteByte('\n')
	}
	return strings.TrimSpace(builder.String()), nil
}

func mustJSON(value any) string {
	encoded, _ := json.Marshal(value)
	return string(encoded)
}
