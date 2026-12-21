package rest

import (
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"
)

// ErrorResponse 错误响应结构
type ErrorResponse struct {
	Error   string `json:"error"`
	Message string `json:"message,omitempty"`
}

// RespondError 返回错误响应
func RespondError(c *gin.Context, statusCode int, errCode string, message string) {
	c.JSON(statusCode, ErrorResponse{
		Error:   errCode,
		Message: message,
	})
}

// RespondSuccess 返回成功响应
func RespondSuccess(c *gin.Context, data interface{}) {
	c.JSON(http.StatusOK, data)
}

// RespondSuccessWithMessage 返回带消息的成功响应
func RespondSuccessWithMessage(c *gin.Context, data interface{}, message string) {
	if data == nil {
		c.JSON(http.StatusOK, gin.H{"message": message})
		return
	}
	c.JSON(http.StatusOK, data)
}

// RespondCreated 返回创建成功响应
func RespondCreated(c *gin.Context, data interface{}) {
	c.JSON(http.StatusCreated, data)
}

// RespondNoContent 返回无内容响应
func RespondNoContent(c *gin.Context) {
	c.Status(http.StatusNoContent)
}

// GetPaginationParams 获取分页参数
func GetPaginationParams(c *gin.Context) (limit, offset int) {
	page, limit := 1, 20
	if value, err := strconv.Atoi(c.Query("page")); err == nil && value > 0 && value <= 1000000 {
		page = value
	}
	if value, err := strconv.Atoi(c.Query("limit")); err == nil && value > 0 && value <= 100 {
		limit = value
	}
	return limit, (page - 1) * limit
}
