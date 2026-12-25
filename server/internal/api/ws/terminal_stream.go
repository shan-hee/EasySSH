package ws

import (
	"context"
	"encoding/json"
	"io"
	"log"
	"sync"
	"sync/atomic"
	"time"

	"github.com/easyssh/shared/protocol"
	"github.com/easyssh/shared/terminalwire"
	"github.com/gorilla/websocket"
)

const (
	terminalCloseClientClosed       = "client_closed"
	terminalCloseRemoteEOF          = "remote_eof"
	terminalCloseNetworkError       = "network_error"
	terminalCloseWebSocketError     = "websocket_error"
	terminalCloseSSHError           = "ssh_error"
	terminalCloseServerShutdown     = "server_shutdown"
	terminalCloseProcessInterrupted = "process_interrupted"
)

// Gorilla permits a single concurrent writer, including SetWriteDeadline.
// Bound writes so an abandoned peer cannot hold the shutdown path indefinitely.
func (tc *terminalConnection) write(final bool, send func() error) error {
	tc.writeMu.Lock()
	defer tc.writeMu.Unlock()
	if tc.closed {
		return io.ErrClosedPipe
	}
	timeout := 30 * time.Second
	if final {
		tc.closed = true
		timeout = time.Second
	}
	if err := tc.conn.SetWriteDeadline(time.Now().Add(timeout)); err != nil {
		return err
	}
	return send()
}

func (tc *terminalConnection) writeJSON(value any) error {
	return tc.write(false, func() error { return tc.conn.WriteJSON(value) })
}

func (tc *terminalConnection) writeBinary(frame []byte) error {
	return tc.write(false, func() error { return tc.conn.WriteMessage(websocket.BinaryMessage, frame) })
}

func (tc *terminalConnection) writeClosed() {
	_ = tc.write(true, func() error {
		// The server historically sends explicit null; the desktop gateway omits data.
		return tc.conn.WriteJSON(protocol.TerminalEnvelope{Type: string(protocol.TerminalServerMessageTypeClosed), Data: json.RawMessage("null")})
	})
}

func (tc *terminalConnection) fail(errorCode, message string, details any) {
	tc.activity.setError(errorCode, message)
	switch errorCode {
	case "initialization_timeout":
		tc.activity.setCloseReason("initialization_timeout")
	case "authentication_failed", "auth_failed":
		tc.activity.setCloseReason("auth_failed")
	default:
		tc.activity.setCloseReason("ssh_error")
	}

	errMsg := protocol.TerminalError{
		Error:   errorCode,
		Message: message,
		Details: details,
	}
	errData, _ := json.Marshal(errMsg)

	if err := tc.writeJSON(protocol.TerminalEnvelope{
		Type: string(protocol.TerminalServerMessageTypeError),
		Data: errData,
	}); err != nil {
		log.Printf("Error sending error message: %v", err)
	}

	time.Sleep(100 * time.Millisecond)
	tc.conn.Close()
}

func (tc *terminalConnection) stream(result terminalInitResult) {
	ctx, stop := context.WithCancel(tc.ctx)
	defer stop()
	var reasonMu sync.Mutex
	var reason string
	setReason := func(next string) {
		if next == "" {
			return
		}
		reasonMu.Lock()
		if reason == "" {
			reason = next
		}
		reasonMu.Unlock()
	}
	finish := func(next string) {
		setReason(next)
		stop()
	}
	var latency terminalwire.Latency
	refresh := func() {
		if ctx.Err() != nil {
			return
		}
		latency.Refresh(func(fn func()) { go fn() }, func() (time.Duration, error) {
			value, err := result.session.Client.MeasureTransportLatency()
			if err != nil {
				log.Printf("Failed to measure SSH transport latency: %v", err)
			}
			return value, err
		})
	}
	refresh()
	go tc.activity.heartbeat(ctx, stop)
	// Drain both streams on EOF; stderr can contain the session's final output.
	var outputs sync.WaitGroup
	for _, reader := range []io.Reader{result.stdout, result.stderr} {
		outputs.Add(1)
		go func() {
			defer outputs.Done()
			if err := terminalwire.CopyOutput(reader, tc.writeBinary); err != nil {
				if ctx.Err() == nil {
					log.Printf("Terminal output: %v", err)
				}
				finish(terminalCloseNetworkError)
				return
			}
		}()
	}
	go func() { outputs.Wait(); finish(terminalCloseRemoteEOF) }()
	go func() { finish(tc.readMessages(result, &latency, refresh)) }()
	<-ctx.Done()
	reasonMu.Lock()
	finalReason := reason
	reasonMu.Unlock()
	if finalReason == "" {
		finalReason = terminalCloseServerShutdown
	}
	tc.activity.setCloseReason(finalReason)
	tc.writeClosed()
}

func (tc *terminalConnection) readMessages(result terminalInitResult, latency *terminalwire.Latency, refresh func()) string {
	session, stdin := result.session, result.stdin
	var completionInFlight atomic.Bool

	for {
		messageType, message, err := tc.conn.ReadMessage()
		if err != nil {
			if websocket.IsUnexpectedCloseError(err, websocket.CloseNormalClosure, websocket.CloseGoingAway, websocket.CloseAbnormalClosure) {
				log.Printf("WebSocket error: %v", err)
				return terminalCloseWebSocketError
			}
			return terminalCloseClientClosed
		}

		switch messageType {
		case websocket.TextMessage:
			// JSON 格式的控制消息
			var msg protocol.TerminalEnvelope
			if err := json.Unmarshal(message, &msg); err != nil {
				log.Printf("Error parsing message: %v", err)
				continue
			}

			switch msg.Type {
			case string(protocol.TerminalClientMessageTypeInput):
				var input protocol.TerminalInput
				if err := json.Unmarshal(msg.Data, &input); err != nil {
					log.Printf("Error parsing input: %v", err)
					continue
				}
				if _, err := stdin.Write([]byte(input.Data)); err != nil {
					log.Printf("Error writing to stdin: %v", err)
					return terminalCloseSSHError
				}

			case string(protocol.TerminalClientMessageTypeResize):
				var resize protocol.TerminalResize
				if err := json.Unmarshal(msg.Data, &resize); err != nil {
					log.Printf("Error parsing resize: %v", err)
					continue
				}
				if err := session.ResizeTerminal(resize.Cols, resize.Rows); err != nil {
					log.Printf("Error resizing terminal: %v", err)
				}

			case string(protocol.TerminalClientMessageTypePing):
				var ping protocol.TerminalPing
				if len(msg.Data) > 0 {
					if err := json.Unmarshal(msg.Data, &ping); err != nil {
						log.Printf("Error parsing ping: %v", err)
					}
				}

				if err := tc.writeJSON(latency.Pong(ping)); err != nil {
					log.Printf("Error sending pong: %v", err)
				}
				refresh()

			case string(protocol.TerminalClientMessageTypeFetchCompletionData):
				// 处理补全数据请求
				var fetchReq protocol.TerminalFetchCompletionData
				if err := json.Unmarshal(msg.Data, &fetchReq); err != nil {
					log.Printf("Error parsing fetch_completion_data: %v", err)
					continue
				}

				// 每条终端仅允许一个在途补全查询，避免反复创建远端 SSH 通道。
				if !completionInFlight.CompareAndSwap(false, true) {
					continue
				}
				go func() {
					defer completionInFlight.Store(false)
					tc.sendCompletionData(session, fetchReq)
				}()

			}

		case websocket.BinaryMessage:
			// 二进制数据直接作为输入发送到 SSH
			if _, err := stdin.Write(message); err != nil {
				log.Printf("Error writing binary to stdin: %v", err)
				return terminalCloseSSHError
			}
		}
	}

}
