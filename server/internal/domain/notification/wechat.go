package notification

import (
	"context"
	"errors"
)

func SendWeComText(ctx context.Context, endpoint, content string) error {
	if endpoint == "" {
		return errors.New("wechat work webhook URL is required")
	}
	return sendRobotText(ctx, endpoint, content)
}
