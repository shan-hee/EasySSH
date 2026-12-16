package notification

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"net/url"
	"strconv"
	"time"
)

// SendDingTalkText uses the same text payload and acknowledgement as WeCom,
// with an optional timestamped signature on the request URL.
func SendDingTalkText(ctx context.Context, endpoint, secret, content string) error {
	if endpoint == "" {
		return errors.New("dingtalk webhook URL is required")
	}
	if secret != "" {
		u, err := url.Parse(endpoint)
		if err != nil {
			return errors.New("invalid notification webhook URL")
		}
		timestamp := strconv.FormatInt(time.Now().UnixMilli(), 10)
		mac := hmac.New(sha256.New, []byte(secret))
		mac.Write([]byte(timestamp + "\n" + secret))
		q := u.Query()
		q.Set("timestamp", timestamp)
		q.Set("sign", base64.StdEncoding.EncodeToString(mac.Sum(nil)))
		u.RawQuery = q.Encode()
		endpoint = u.String()
	}
	return sendRobotText(ctx, endpoint, content)
}
