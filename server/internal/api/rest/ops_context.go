package rest

import (
	"errors"
	"net/http"
	"strings"

	"github.com/easyssh/server/internal/domain/opscontext"
	"github.com/gin-gonic/gin"
)

type OpsContextHandler struct {
	service *opscontext.Service
}

func NewOpsContextHandler(service *opscontext.Service) *OpsContextHandler {
	return &OpsContextHandler{service: service}
}

type opsContextInput struct {
	ScopeType       opscontext.ScopeType `json:"scope_type" binding:"required"`
	ScopeID         string               `json:"scope_id"`
	ContentMarkdown string               `json:"content_markdown"`
	ExpectedVersion int64                `json:"expected_version"`
}

type opsContextProposalInput struct {
	ScopeType       opscontext.ScopeType `json:"scope_type" binding:"required"`
	ScopeID         string               `json:"scope_id"`
	BaseVersion     int64                `json:"base_version"`
	ProposedContent string               `json:"proposed_content"`
	Diff            string               `json:"diff"`
	Reason          string               `json:"reason"`
}

func opsContextError(c *gin.Context, err error) {
	switch {
	case errors.Is(err, opscontext.ErrInvalidScope), errors.Is(err, opscontext.ErrInvalidContent):
		RespondError(c, http.StatusBadRequest, "invalid_ops_context", err.Error())
	case errors.Is(err, opscontext.ErrContentTooLarge):
		RespondError(c, http.StatusRequestEntityTooLarge, "ops_context_too_large", err.Error())
	case errors.Is(err, opscontext.ErrContextNotFound):
		RespondError(c, http.StatusNotFound, "ops_context_not_found", err.Error())
	case errors.Is(err, opscontext.ErrVersionConflict):
		RespondError(c, http.StatusConflict, "ops_context_version_conflict", err.Error())
	case errors.Is(err, opscontext.ErrProposalNotFound):
		RespondError(c, http.StatusNotFound, "ops_context_proposal_not_found", err.Error())
	case errors.Is(err, opscontext.ErrInvalidProposal):
		RespondError(c, http.StatusBadRequest, "invalid_ops_context_proposal", err.Error())
	default:
		accessError(c, err)
	}
}

func (h *OpsContextHandler) List(c *gin.Context) {
	scopeType := opscontext.ScopeType(strings.TrimSpace(c.Query("scope_type")))
	rows, err := h.service.List(c.Request.Context(), opscontext.Filter{
		ScopeType: scopeType,
		ScopeID:   strings.TrimSpace(c.Query("scope_id")),
	})
	if err != nil {
		opsContextError(c, err)
		return
	}
	RespondSuccess(c, gin.H{"items": rows})
}

func (h *OpsContextHandler) Upsert(c *gin.Context) {
	var input opsContextInput
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, opscontext.MaxContentBytes+8<<10)
	if err := c.ShouldBindJSON(&input); err != nil {
		opsContextError(c, opscontext.ErrInvalidContent)
		return
	}
	row, err := h.service.Upsert(c.Request.Context(), opscontext.Input{
		ScopeType:       input.ScopeType,
		ScopeID:         input.ScopeID,
		ContentMarkdown: input.ContentMarkdown,
		ExpectedVersion: input.ExpectedVersion,
	})
	if err != nil {
		opsContextError(c, err)
		return
	}
	RespondSuccess(c, row)
}

func (h *OpsContextHandler) GetForServer(c *gin.Context) {
	serverID, ok := accessID(c, "server_id")
	if !ok {
		return
	}
	rows, err := h.service.EffectiveForServer(c.Request.Context(), serverID)
	if err != nil {
		opsContextError(c, err)
		return
	}
	RespondSuccess(c, gin.H{"items": rows})
}

func (h *OpsContextHandler) History(c *gin.Context) {
	rows, err := h.service.History(c.Request.Context(), opscontext.Filter{
		ScopeType: opscontext.ScopeType(strings.TrimSpace(c.Query("scope_type"))),
		ScopeID:   strings.TrimSpace(c.Query("scope_id")),
	})
	if err != nil {
		opsContextError(c, err)
		return
	}
	RespondSuccess(c, gin.H{"items": rows})
}

func (h *OpsContextHandler) ListProposals(c *gin.Context) {
	rows, err := h.service.ListProposals(c.Request.Context(), opscontext.ProposalFilter{
		ScopeType: opscontext.ScopeType(strings.TrimSpace(c.Query("scope_type"))),
		ScopeID:   strings.TrimSpace(c.Query("scope_id")),
		Status:    opscontext.ProposalStatus(strings.TrimSpace(c.Query("status"))),
	})
	if err != nil {
		opsContextError(c, err)
		return
	}
	RespondSuccess(c, gin.H{"items": rows})
}

func (h *OpsContextHandler) CreateProposal(c *gin.Context) {
	var input opsContextProposalInput
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, opscontext.MaxContentBytes*2)
	if err := c.ShouldBindJSON(&input); err != nil {
		opsContextError(c, opscontext.ErrInvalidProposal)
		return
	}
	row, err := h.service.CreateProposal(c.Request.Context(), opscontext.ProposalInput{
		ScopeType:       input.ScopeType,
		ScopeID:         input.ScopeID,
		BaseVersion:     input.BaseVersion,
		ProposedContent: input.ProposedContent,
		Diff:            input.Diff,
		Reason:          input.Reason,
	})
	if err != nil {
		opsContextError(c, err)
		return
	}
	RespondCreated(c, row)
}

func (h *OpsContextHandler) ReviewProposal(c *gin.Context) {
	id, ok := accessID(c, "id")
	if !ok {
		return
	}
	status := opscontext.ProposalStatus(strings.TrimSpace(c.Query("status")))
	row, err := h.service.ReviewProposal(c.Request.Context(), id, status)
	if err != nil {
		opsContextError(c, err)
		return
	}
	RespondSuccess(c, row)
}
