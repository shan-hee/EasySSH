package opscontext

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/easyssh/server/internal/access"
	serverdomain "github.com/easyssh/server/internal/domain/server"
	"github.com/easyssh/shared/protocol"
	"github.com/google/uuid"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

const MaxContentBytes = 32 << 10

const (
	MaxGlobalContentBytes = 8 << 10
	MaxGroupContentBytes  = 16 << 10
	MaxServerContentBytes = 32 << 10
	MaxProposalReasonSize = 256
)

type ScopeType string

const (
	ScopeGlobal ScopeType = "global"
	ScopeGroup  ScopeType = "group"
	ScopeServer ScopeType = "server"
)

func (s ScopeType) Valid() bool {
	return s == ScopeGlobal || s == ScopeGroup || s == ScopeServer
}

var (
	ErrInvalidScope     = errors.New("invalid operations context scope")
	ErrContextNotFound  = errors.New("operations context not found")
	ErrVersionConflict  = errors.New("operations context changed; reload before saving")
	ErrContentTooLarge  = errors.New("operations context content exceeds the size limit")
	ErrInvalidContent   = errors.New("operations context content is invalid")
	ErrProposalNotFound = errors.New("operations context proposal not found")
	ErrInvalidProposal  = errors.New("invalid operations context proposal")
)

// Context stores the current human-maintained operations context for one
// owner and one scope. History and AI proposals will use the version as their
// optimistic concurrency anchor.
type Context struct {
	ID              uuid.UUID `gorm:"type:char(36);primaryKey;not null" json:"id"`
	OwnerID         uuid.UUID `gorm:"type:char(36);not null;uniqueIndex:idx_ops_context_owner_scope,priority:1" json:"-"`
	ScopeType       ScopeType `gorm:"type:varchar(16);not null;uniqueIndex:idx_ops_context_owner_scope,priority:2" json:"scope_type"`
	ScopeID         string    `gorm:"size:36;not null;default:'';uniqueIndex:idx_ops_context_owner_scope,priority:3" json:"scope_id"`
	ContentMarkdown string    `gorm:"type:text;not null;default:''" json:"content_markdown"`
	Version         int64     `gorm:"not null;default:1" json:"version"`
	UpdatedBy       uuid.UUID `gorm:"type:char(36);not null" json:"updated_by"`
	CreatedAt       time.Time `gorm:"not null" json:"created_at"`
	UpdatedAt       time.Time `gorm:"not null" json:"updated_at"`
}

func (Context) TableName() string { return "ops_contexts" }

type Revision struct {
	ID              uuid.UUID `gorm:"type:char(36);primaryKey;not null" json:"id"`
	OwnerID         uuid.UUID `gorm:"type:char(36);not null;index" json:"-"`
	ContextID       uuid.UUID `gorm:"type:char(36);not null;index" json:"context_id"`
	ScopeType       ScopeType `gorm:"type:varchar(16);not null" json:"scope_type"`
	ScopeID         string    `gorm:"size:36;not null;default:''" json:"scope_id"`
	ContentMarkdown string    `gorm:"type:text;not null;default:''" json:"content_markdown"`
	Version         int64     `gorm:"not null" json:"version"`
	UpdatedBy       uuid.UUID `gorm:"type:char(36);not null" json:"updated_by"`
	CreatedAt       time.Time `gorm:"not null" json:"created_at"`
}

func (Revision) TableName() string { return "ops_context_revisions" }

type ProposalStatus string

const (
	ProposalPending   ProposalStatus = "pending"
	ProposalApplied   ProposalStatus = "applied"
	ProposalDismissed ProposalStatus = "dismissed"
	ProposalConflict  ProposalStatus = "conflict"
)

type Proposal struct {
	ID              uuid.UUID      `gorm:"type:char(36);primaryKey;not null" json:"id"`
	OwnerID         uuid.UUID      `gorm:"type:char(36);not null;index" json:"-"`
	ScopeType       ScopeType      `gorm:"type:varchar(16);not null" json:"scope_type"`
	ScopeID         string         `gorm:"size:36;not null;default:''" json:"scope_id"`
	BaseVersion     int64          `gorm:"not null;default:0" json:"base_version"`
	ProposedContent string         `gorm:"type:text;not null;default:''" json:"proposed_content"`
	Diff            string         `gorm:"type:text;not null;default:''" json:"diff"`
	Reason          string         `gorm:"size:256;not null;default:''" json:"reason"`
	ProposedBy      uuid.UUID      `gorm:"type:char(36);not null" json:"proposed_by"`
	Status          ProposalStatus `gorm:"type:varchar(16);not null;default:pending;index" json:"status"`
	CreatedAt       time.Time      `gorm:"not null" json:"created_at"`
	UpdatedAt       time.Time      `gorm:"not null" json:"updated_at"`
}

func (Proposal) TableName() string { return "ops_context_proposals" }

type Input struct {
	ScopeType       ScopeType
	ScopeID         string
	ContentMarkdown string
	ExpectedVersion int64
}

type ProposalInput struct {
	ScopeType       ScopeType
	ScopeID         string
	BaseVersion     int64
	ProposedContent string
	Diff            string
	Reason          string
}

type ProposalFilter struct {
	ScopeType ScopeType
	ScopeID   string
	Status    ProposalStatus
}

type Filter struct {
	ScopeType ScopeType
	ScopeID   string
}

type Service struct{ db *gorm.DB }

func NewService(db *gorm.DB) *Service { return &Service{db: db} }

func (s *Service) List(ctx context.Context, filter Filter) ([]Context, error) {
	ownerID, err := currentOwner(ctx)
	if err != nil {
		return nil, err
	}
	if filter.ScopeType != "" && !filter.ScopeType.Valid() {
		return nil, ErrInvalidScope
	}
	query := s.db.WithContext(ctx).Where("owner_id = ?", ownerID)
	if filter.ScopeType != "" {
		query = query.Where("scope_type = ?", filter.ScopeType)
		if filter.ScopeType == ScopeGlobal {
			filter.ScopeID = ""
		}
		if filter.ScopeID != "" {
			normalized, err := normalizeScopeID(filter.ScopeType, filter.ScopeID)
			if err != nil {
				return nil, err
			}
			query = query.Where("scope_id = ?", normalized)
		}
	}
	var rows []Context
	if err := query.Order("scope_type ASC, scope_id ASC").Find(&rows).Error; err != nil {
		return nil, err
	}
	if rows == nil {
		rows = []Context{}
	}
	return rows, nil
}

func (s *Service) Get(ctx context.Context, scopeType ScopeType, scopeID string) (*Context, error) {
	ownerID, err := currentOwner(ctx)
	if err != nil {
		return nil, err
	}
	scopeID, err = normalizeScopeID(scopeType, scopeID)
	if err != nil {
		return nil, err
	}
	var row Context
	if err := s.db.WithContext(ctx).Where("owner_id = ? AND scope_type = ? AND scope_id = ?", ownerID, scopeType, scopeID).First(&row).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, ErrContextNotFound
		}
		return nil, err
	}
	return &row, nil
}

func (s *Service) Upsert(ctx context.Context, input Input) (*Context, error) {
	ownerID, err := currentOwner(ctx)
	if err != nil {
		return nil, err
	}
	if err := validateContent(input.ScopeType, input.ContentMarkdown); err != nil {
		return nil, err
	}
	scopeID, err := normalizeScopeID(input.ScopeType, input.ScopeID)
	if err != nil {
		return nil, err
	}
	if err := s.validateScopeTarget(ctx, input.ScopeType, scopeID); err != nil {
		return nil, err
	}
	if input.ExpectedVersion < 0 {
		return nil, ErrVersionConflict
	}

	var row Context
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		query := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("owner_id = ? AND scope_type = ? AND scope_id = ?", ownerID, input.ScopeType, scopeID)
		findErr := query.First(&row).Error
		now := time.Now().UTC()
		switch {
		case errors.Is(findErr, gorm.ErrRecordNotFound):
			if input.ExpectedVersion != 0 {
				return ErrVersionConflict
			}
			row = Context{
				ID:              uuid.New(),
				OwnerID:         ownerID,
				ScopeType:       input.ScopeType,
				ScopeID:         scopeID,
				ContentMarkdown: input.ContentMarkdown,
				Version:         1,
				UpdatedBy:       ownerID,
				CreatedAt:       now,
				UpdatedAt:       now,
			}
			if err := tx.Create(&row).Error; err != nil {
				return err
			}
			return tx.Create(newRevision(row)).Error
		case findErr != nil:
			return findErr
		case input.ExpectedVersion != row.Version:
			return ErrVersionConflict
		default:
			row.ContentMarkdown = input.ContentMarkdown
			row.Version++
			row.UpdatedBy = ownerID
			row.UpdatedAt = now
			if err := tx.Model(&row).Select("content_markdown", "version", "updated_by", "updated_at").Updates(&row).Error; err != nil {
				return err
			}
			return tx.Create(newRevision(row)).Error
		}
	})
	if err != nil {
		return nil, err
	}
	return &row, nil
}

func (s *Service) History(ctx context.Context, filter Filter) ([]Revision, error) {
	ownerID, err := currentOwner(ctx)
	if err != nil {
		return nil, err
	}
	if filter.ScopeType != "" && !filter.ScopeType.Valid() {
		return nil, ErrInvalidScope
	}
	query := s.db.WithContext(ctx).Where("owner_id = ?", ownerID)
	if filter.ScopeType != "" {
		query = query.Where("scope_type = ?", filter.ScopeType)
		if filter.ScopeID != "" {
			scopeID, err := normalizeScopeID(filter.ScopeType, filter.ScopeID)
			if err != nil {
				return nil, err
			}
			query = query.Where("scope_id = ?", scopeID)
		}
	}
	var rows []Revision
	if err := query.Order("created_at DESC, version DESC").Find(&rows).Error; err != nil {
		return nil, err
	}
	if rows == nil {
		rows = []Revision{}
	}
	return rows, nil
}

func (s *Service) CreateProposal(ctx context.Context, input ProposalInput) (*Proposal, error) {
	ownerID, err := currentOwner(ctx)
	if err != nil {
		return nil, err
	}
	if input.BaseVersion < 0 || len([]byte(input.Reason)) > MaxProposalReasonSize || strings.IndexByte(input.Reason, 0) >= 0 {
		return nil, ErrInvalidProposal
	}
	scopeID, err := normalizeScopeID(input.ScopeType, input.ScopeID)
	if err != nil {
		return nil, err
	}
	if err := s.validateScopeTarget(ctx, input.ScopeType, scopeID); err != nil {
		return nil, err
	}
	if err := validateContent(input.ScopeType, input.ProposedContent); err != nil {
		return nil, err
	}
	if len([]byte(input.Diff)) > MaxContentBytes || strings.IndexByte(input.Diff, 0) >= 0 {
		return nil, ErrInvalidProposal
	}
	var current Context
	findErr := s.db.WithContext(ctx).Where("owner_id = ? AND scope_type = ? AND scope_id = ?", ownerID, input.ScopeType, scopeID).First(&current).Error
	if errors.Is(findErr, gorm.ErrRecordNotFound) {
		if input.BaseVersion != 0 {
			return nil, ErrVersionConflict
		}
	} else if findErr != nil {
		return nil, findErr
	} else if current.Version != input.BaseVersion {
		return nil, ErrVersionConflict
	}
	now := time.Now().UTC()
	proposal := &Proposal{ID: uuid.New(), OwnerID: ownerID, ScopeType: input.ScopeType, ScopeID: scopeID, BaseVersion: input.BaseVersion, ProposedContent: input.ProposedContent, Diff: input.Diff, Reason: input.Reason, ProposedBy: ownerID, Status: ProposalPending, CreatedAt: now, UpdatedAt: now}
	if err := s.db.WithContext(ctx).Create(proposal).Error; err != nil {
		return nil, err
	}
	return proposal, nil
}

func (s *Service) ListProposals(ctx context.Context, filter ProposalFilter) ([]Proposal, error) {
	ownerID, err := currentOwner(ctx)
	if err != nil {
		return nil, err
	}
	if filter.ScopeType != "" && !filter.ScopeType.Valid() {
		return nil, ErrInvalidScope
	}
	query := s.db.WithContext(ctx).Where("owner_id = ?", ownerID)
	if filter.ScopeType != "" {
		query = query.Where("scope_type = ?", filter.ScopeType)
		if filter.ScopeID != "" {
			scopeID, err := normalizeScopeID(filter.ScopeType, filter.ScopeID)
			if err != nil {
				return nil, err
			}
			query = query.Where("scope_id = ?", scopeID)
		}
	}
	if filter.Status != "" {
		switch filter.Status {
		case ProposalPending, ProposalApplied, ProposalDismissed, ProposalConflict:
		default:
			return nil, ErrInvalidProposal
		}
		query = query.Where("status = ?", filter.Status)
	}
	var rows []Proposal
	if err := query.Order("created_at DESC").Find(&rows).Error; err != nil {
		return nil, err
	}
	if rows == nil {
		rows = []Proposal{}
	}
	return rows, nil
}

func (s *Service) ReviewProposal(ctx context.Context, id uuid.UUID, status ProposalStatus) (*Proposal, error) {
	ownerID, err := currentOwner(ctx)
	if err != nil {
		return nil, err
	}
	if id == uuid.Nil || status != ProposalApplied && status != ProposalDismissed {
		return nil, ErrInvalidProposal
	}
	var proposal Proposal
	conflict := false
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("id = ? AND owner_id = ?", id, ownerID).First(&proposal).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrProposalNotFound
			}
			return err
		}
		if proposal.Status != ProposalPending {
			return ErrInvalidProposal
		}
		if status == ProposalDismissed {
			proposal.Status = status
			proposal.UpdatedAt = time.Now().UTC()
			return tx.Model(&proposal).Select("status", "updated_at").Updates(&proposal).Error
		}
		var row Context
		findErr := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("owner_id = ? AND scope_type = ? AND scope_id = ?", ownerID, proposal.ScopeType, proposal.ScopeID).First(&row).Error
		if errors.Is(findErr, gorm.ErrRecordNotFound) {
			if proposal.BaseVersion != 0 {
				proposal.Status = ProposalConflict
				proposal.UpdatedAt = time.Now().UTC()
				conflict = true
				return tx.Model(&proposal).Select("status", "updated_at").Updates(&proposal).Error
			}
			row = Context{ID: uuid.New(), OwnerID: ownerID, ScopeType: proposal.ScopeType, ScopeID: proposal.ScopeID, ContentMarkdown: proposal.ProposedContent, Version: 1, UpdatedBy: ownerID}
		} else if findErr != nil {
			return findErr
		} else {
			if row.Version != proposal.BaseVersion {
				proposal.Status = ProposalConflict
				proposal.UpdatedAt = time.Now().UTC()
				conflict = true
				return tx.Model(&proposal).Select("status", "updated_at").Updates(&proposal).Error
			}
			row.ContentMarkdown = proposal.ProposedContent
			row.Version++
			row.UpdatedBy = ownerID
			row.UpdatedAt = time.Now().UTC()
		}
		if row.CreatedAt.IsZero() {
			row.CreatedAt = time.Now().UTC()
		}
		if err := tx.Save(&row).Error; err != nil {
			return err
		}
		if err := tx.Create(newRevision(row)).Error; err != nil {
			return err
		}
		proposal.Status = ProposalApplied
		proposal.UpdatedAt = time.Now().UTC()
		return tx.Model(&proposal).Select("status", "updated_at").Updates(&proposal).Error
	})
	if err != nil {
		return nil, err
	}
	if conflict {
		return nil, ErrVersionConflict
	}
	return &proposal, nil
}

func newRevision(row Context) *Revision {
	return &Revision{ID: uuid.New(), OwnerID: row.OwnerID, ContextID: row.ID, ScopeType: row.ScopeType, ScopeID: row.ScopeID, ContentMarkdown: row.ContentMarkdown, Version: row.Version, UpdatedBy: row.UpdatedBy, CreatedAt: row.UpdatedAt}
}

// EffectiveForServer returns only the layers that exist. It is intentionally
// kept as a domain method so MCP, internal AI and HTTP callers can share the
// same inheritance order without reimplementing it.
func (s *Service) EffectiveForServer(ctx context.Context, serverID uuid.UUID) ([]Context, error) {
	ownerID, err := currentOwner(ctx)
	if err != nil {
		return nil, err
	}
	if serverID == uuid.Nil {
		return nil, ErrInvalidScope
	}
	return s.effectiveForOwner(ctx, ownerID, serverID, protocol.ContextScopes{Server: true, Group: true, Global: true})
}

// ReadForServer applies the resource grant and context scopes together. A
// visitor's server resource grant never implies access to the group or global
// layer, and denied layers are omitted entirely from the result.
func (s *Service) ReadForServer(ctx context.Context, serverID uuid.UUID) ([]Context, error) {
	if serverID == uuid.Nil {
		return nil, ErrInvalidScope
	}
	scope := access.Current(ctx)
	if scope.IsOwner() {
		if err := scope.RequireOwner(ctx, protocol.WorkspaceRead); err != nil {
			return nil, err
		}
		ownerID, err := uuid.Parse(scope.Actor().ID)
		if err != nil || ownerID == uuid.Nil {
			return nil, access.ErrForbidden
		}
		return s.effectiveForOwner(ctx, ownerID, serverID, protocol.ContextScopes{Server: true, Group: true, Global: true})
	}
	if err := scope.Check(ctx, access.Requirement{Action: protocol.WorkspaceRead, ServerID: serverID.String()}); err != nil {
		return nil, err
	}
	grantID, err := uuid.Parse(scope.Actor().GrantID)
	if err != nil || grantID == uuid.Nil {
		return nil, access.ErrForbidden
	}
	var grantRow struct {
		ContextScopes protocol.ContextScopes `gorm:"serializer:json;column:context_scopes"`
	}
	if err := s.db.WithContext(ctx).Table("grants").Select("context_scopes").Where("id = ?", grantID).First(&grantRow).Error; err != nil {
		return nil, err
	}
	contextScopes := grantRow.ContextScopes
	if !contextScopes.Server && !contextScopes.Group && !contextScopes.Global {
		contextScopes.Server = true
	}
	var owner struct{ ID uuid.UUID }
	if err := s.db.WithContext(ctx).Table("owners").Select("id").Where("slot = ?", 1).First(&owner).Error; err != nil {
		return nil, err
	}
	return s.effectiveForOwner(ctx, owner.ID, serverID, contextScopes)
}

func (s *Service) effectiveForOwner(ctx context.Context, ownerID, serverID uuid.UUID, allowed protocol.ContextScopes) ([]Context, error) {
	var target serverdomain.Server
	if err := s.db.WithContext(ctx).Select("id", "group_id").First(&target, "id = ?", serverID).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, ErrContextNotFound
		}
		return nil, err
	}
	query := s.db.WithContext(ctx).Where("owner_id = ?", ownerID)
	var rows []Context
	conditions := make([]string, 0, 3)
	args := make([]any, 0, 4)
	if allowed.Global {
		conditions = append(conditions, "(scope_type = ? AND scope_id = '')")
		args = append(args, ScopeGlobal)
	}
	if allowed.Server {
		conditions = append(conditions, "(scope_type = ? AND scope_id = ?)")
		args = append(args, ScopeServer, serverID.String())
	}
	if len(conditions) > 0 {
		if err := query.Where(strings.Join(conditions, " OR "), args...).Find(&rows).Error; err != nil {
			return nil, err
		}
	}
	if rows == nil {
		rows = []Context{}
	}
	if allowed.Group && target.GroupID != nil {
		var group Context
		if err := s.db.WithContext(ctx).Where("owner_id = ? AND scope_type = ? AND scope_id = ?", ownerID, ScopeGroup, target.GroupID.String()).First(&group).Error; err == nil {
			rows = append(rows, group)
		} else if !errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, err
		}
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	// Stable inheritance order lets callers apply global, group, then server.
	order := map[ScopeType]int{ScopeGlobal: 0, ScopeGroup: 1, ScopeServer: 2}
	for i := 1; i < len(rows); i++ {
		for j := i; j > 0 && order[rows[j].ScopeType] < order[rows[j-1].ScopeType]; j-- {
			rows[j], rows[j-1] = rows[j-1], rows[j]
		}
	}
	return rows, nil
}

func (s *Service) validateScopeTarget(ctx context.Context, scopeType ScopeType, scopeID string) error {
	if scopeType == ScopeGlobal {
		return nil
	}
	var model any
	if scopeType == ScopeGroup {
		model = &serverdomain.ServerGroup{}
	} else {
		model = &serverdomain.Server{}
	}
	if err := s.db.WithContext(ctx).Select("id").First(model, "id = ?", scopeID).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return ErrInvalidScope
		}
		return err
	}
	return nil
}

func currentOwner(ctx context.Context) (uuid.UUID, error) {
	scope := access.Current(ctx)
	if err := scope.RequireOwner(ctx, protocol.ResourcesManage); err != nil {
		return uuid.Nil, err
	}
	ownerID, err := uuid.Parse(scope.Actor().ID)
	if err != nil || ownerID == uuid.Nil {
		return uuid.Nil, access.ErrForbidden
	}
	return ownerID, nil
}

func normalizeScopeID(scopeType ScopeType, raw string) (string, error) {
	if !scopeType.Valid() {
		return "", ErrInvalidScope
	}
	if scopeType == ScopeGlobal {
		if strings.TrimSpace(raw) != "" && strings.TrimSpace(raw) != "global" {
			return "", ErrInvalidScope
		}
		return "", nil
	}
	id, err := uuid.Parse(strings.TrimSpace(raw))
	if err != nil || id == uuid.Nil {
		return "", ErrInvalidScope
	}
	return id.String(), nil
}

func validateContent(scopeType ScopeType, content string) error {
	limit := MaxContentBytes
	switch scopeType {
	case ScopeGlobal:
		limit = MaxGlobalContentBytes
	case ScopeGroup:
		limit = MaxGroupContentBytes
	case ScopeServer:
		limit = MaxServerContentBytes
	}
	if len([]byte(content)) > limit {
		return ErrContentTooLarge
	}
	if strings.IndexByte(content, 0) >= 0 {
		return ErrInvalidContent
	}
	return nil
}
