package terminalwire

import (
	"encoding/json"
	"errors"
	"io"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/easyssh/shared/protocol"
)

type finalRead struct{ err error }

func (f finalRead) Read(buf []byte) (int, error) { return copy(buf, []byte{0, 255, 13, 10}), f.err }

func TestOutputPreservesLastBinaryChunk(t *testing.T) {
	failure := errors.New("read failure")
	for _, tt := range []struct{ readErr, want error }{{io.EOF, nil}, {failure, failure}} {
		var data []byte
		err := CopyOutput(finalRead{tt.readErr}, func(b []byte) error { data = append(data, b...); return nil })
		if !errors.Is(err, tt.want) || !reflect.DeepEqual(data, []byte{0, 255, 13, 10}) {
			t.Fatalf("data=%v, err=%v", data, err)
		}
	}
	writeErr := errors.New("write failed")
	if err := CopyOutput(strings.NewReader("terminal output"), func([]byte) error { return writeErr }); !errors.Is(err, writeErr) {
		t.Fatalf("write error: %v", err)
	}
}

func TestLatencyOnlyPublishesCompletedSamples(t *testing.T) {
	var p Latency
	ping := protocol.TerminalPing{ID: "test", TS: 23}
	pong := func() protocol.TerminalPong {
		env := p.Pong(ping)
		var out protocol.TerminalPong
		if env.Type != "pong" || json.Unmarshal(env.Data, &out) != nil || out.ID == nil || *out.ID != ping.ID || out.TS == nil || *out.TS != ping.TS || out.ServerRecvTS == nil || out.ServerSendTS == nil {
			t.Fatalf("unexpected reply: %s", env.Data)
		}
		return out
	}
	var queued []func()
	spawn := func(fn func()) { queued = append(queued, fn) }
	measure := func() (time.Duration, error) { return 9 * time.Millisecond, nil }
	for range 5 {
		p.Refresh(spawn, measure)
	}
	if len(queued) != 1 || pong().SSHLatencyMs != nil || pong().SSHLatencyMeasuredAt != nil {
		t.Fatal("duplicate or prematurely published sample")
	}
	queued[0]()
	p.Refresh(spawn, measure)
	reply := pong()
	if len(queued) != 1 || reply.SSHLatencyMs == nil || *reply.SSHLatencyMs != 9 || reply.SSHLatencyMeasuredAt == nil {
		t.Fatalf("uncached or partial sample: %+v", reply)
	}
	p.last.Store(&latencySample{7, time.Now().Add(-2 * latencyInterval)})
	p.Refresh(spawn, func() (time.Duration, error) { return 0, io.EOF })
	queued[1]()
	if *pong().SSHLatencyMs != 7 {
		t.Fatal("error overwrote last sample")
	}
	p.Refresh(spawn, measure)
	queued[2]()
	if *pong().SSHLatencyMs != 9 {
		t.Fatal("failed probe blocked retry")
	}
}

func TestSFTPErrorPrecedence(t *testing.T) {
	for _, tt := range []struct{ message, code string }{
		{"Host key verification failed: permission denied", "sftp_host_key_changed"},
		{"Host key trust has been revoked", "host_key_revoked"},
		{"Authentication cancelled", "auth_cancelled"},
		{"PRIVATE_KEY_PASSPHRASE_INVALID", "sftp_private_key_passphrase_invalid"},
		{"private_key_passphrase_required", "sftp_private_key_passphrase_required"},
		{"keyboard_interactive_required", "keyboard_interactive_required"},
		{"Permission denied", "sftp_credential_required"},
		{"socket closed", "sftp_auth_failed"},
	} {
		err := errors.New(tt.message)
		if got, _ := SFTPError(err, CredentialIssue(err)); got != tt.code {
			t.Errorf("%q: got %q, want %q", tt.message, got, tt.code)
		}
	}
	if CredentialIssue(nil) || PassphraseCode(nil) != "" || CredentialIssue(errors.New("attempted methods")) || !CredentialIssue(errors.New("attempted methods"), "attempted methods") {
		t.Fatal("host-specific markers leaked")
	}
}
