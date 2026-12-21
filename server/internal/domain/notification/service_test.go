package notification

import (
	"bytes"
	"encoding/json"
	"html/template"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestEmailTemplatesRenderOnlyTheIntendedFields(t *testing.T) {
	for _, tc := range []struct {
		name         string
		template     *template.Template
		data         any
		want, absent string
	}{
		{"alert", alertEmail, alertData{Username: "<owner>", AlertMessage: "A & B"}, "A &amp; B", "设备名称"},
		{"device", loginEmail, loginData{Username: "<owner>", Device: true, DeviceName: "phone <new>"}, "phone &lt;new&gt;", "新地点登录告警"},
		{"location", loginEmail, loginData{Username: "<owner>", Location: "A & B"}, "A &amp; B", "设备名称"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var body bytes.Buffer
			if err := tc.template.Execute(&body, tc.data); err != nil {
				t.Fatal(err)
			}
			html := body.String()
			if !strings.Contains(html, "&lt;owner&gt;") || !strings.Contains(html, tc.want) ||
				strings.Contains(html, tc.absent) || strings.Contains(html, "ZgotmplZ") || strings.Contains(html, "<owner>") {
				t.Fatal("incorrect email content or escaping")
			}
		})
	}
}

func TestRobotMessagesUseSharedTextFormat(t *testing.T) {
	const text = "任务完成 <ok>"
	endpoint := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost || r.Header.Get("Content-Type") != "application/json" {
			t.Error("expected JSON POST")
		}
		var payload struct {
			MsgType string
			Text    struct{ Content string }
		}
		if err := json.NewDecoder(r.Body).Decode(&payload); err != nil || payload.MsgType != "text" || payload.Text.Content != text {
			t.Errorf("payload=%+v err=%v", payload, err)
		}
		_, _ = w.Write([]byte(`{"errcode":0}`))
	}))
	defer endpoint.Close()
	if err := SendDingTalkText(t.Context(), endpoint.URL, "", text); err != nil {
		t.Fatal(err)
	}
	if err := SendWeComText(t.Context(), endpoint.URL, text); err != nil {
		t.Fatal(err)
	}
}

func TestInvalidWebhookMethodDoesNotFallBackToGET(t *testing.T) {
	if _, err := NewWebhookService(&WebhookConfig{URL: "https://example.test", Method: "PUT"}); err == nil {
		t.Fatal("unsupported webhook method accepted")
	}
}
