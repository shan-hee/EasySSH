package rest

import (
	"context"
	"net/http"
	"time"

	"github.com/easyssh/server/internal/platform"
	"github.com/easyssh/shared/protocol"
	"github.com/gin-gonic/gin"
)

type RuntimeHandler struct {
	runtimeInfo platform.RuntimeInfo
	pingDB      func(context.Context) error
}

func NewRuntimeHandler(info platform.RuntimeInfo, pingDB func(context.Context) error) *RuntimeHandler {
	return &RuntimeHandler{runtimeInfo: info, pingDB: pingDB}
}

func (h *RuntimeHandler) GetRuntime(c *gin.Context) {
	c.JSON(http.StatusOK, h.runtimeInfo)
}

// Health reports dependency health separately from HTTP process liveness.
func (h *RuntimeHandler) Health(c *gin.Context) {
	ctx, cancel := context.WithTimeout(c.Request.Context(), 500*time.Millisecond)
	defer cancel()
	status := "ok"
	if err := h.pingDB(ctx); err != nil {
		status = "error: " + err.Error()
	}
	c.JSON(http.StatusOK, gin.H{
		"status": "ok", "service": "easyssh-api", "version": h.runtimeInfo.Version,
		"dependencies": gin.H{"database": status},
	})
}

func (h *RuntimeHandler) HeadPing(c *gin.Context) { c.Status(http.StatusOK) }
func (h *RuntimeHandler) Ping(c *gin.Context) {
	c.JSON(http.StatusOK, protocol.PingResult{Pong: time.Now().UnixMilli()})
}
