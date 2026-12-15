package app

import (
	"context"
	"encoding/json"
	"io"
	"log"

	"github.com/coder/websocket"
	"github.com/easyssh/shared/protocol"
	"github.com/easyssh/shared/terminalwire"
	"golang.org/x/crypto/ssh"
)

func (r *desktopGatewayTerminalRuntime) writeJSON(ctx context.Context, value any) error {
	data, err := json.Marshal(value)
	if err != nil {
		return err
	}
	r.writeMu.Lock()
	defer r.writeMu.Unlock()
	writeCtx, cancel := context.WithTimeout(ctx, desktopGatewayWriteTimeout)
	defer cancel()
	return r.conn.Write(writeCtx, websocket.MessageText, data)
}

func (r *desktopGatewayTerminalRuntime) writeBinary(ctx context.Context, data []byte) error {
	r.writeMu.Lock()
	defer r.writeMu.Unlock()
	writeCtx, cancel := context.WithTimeout(ctx, desktopGatewayWriteTimeout)
	defer cancel()
	return r.conn.Write(writeCtx, websocket.MessageBinary, data)
}

func (r *desktopGatewayTerminalRuntime) sendError(ctx context.Context, code string, message string) {
	data, _ := json.Marshal(protocol.TerminalError{
		Error:   code,
		Message: message,
	})
	_ = r.writeJSON(ctx, protocol.TerminalEnvelope{
		Type: string(protocol.TerminalServerMessageTypeError),
		Data: data,
	})
}

func (r *desktopGatewayTerminalRuntime) copyTerminalOutput(ctx context.Context, reader io.Reader, closeDone func()) {
	if err := terminalwire.CopyOutput(reader, func(frame []byte) error { return r.writeBinary(ctx, frame) }); err != nil {
		log.Printf("desktop terminal output failed: %v", err)
		closeDone()
	}
}

func (r *desktopGatewayTerminalRuntime) readTerminalMessages(
	ctx context.Context,
	closeDone func(),
	onPing func(protocol.TerminalPing),
	onFetchCompletionData func(protocol.TerminalFetchCompletionData),
) {
	for {
		messageType, payload, err := r.conn.Read(ctx)
		if err != nil {
			closeDone()
			return
		}
		switch messageType {
		case websocket.MessageBinary:
			if len(payload) == 0 {
				continue
			}
			if err := r.writeTerminalInput(payload); err != nil {
				closeDone()
				return
			}
		case websocket.MessageText:
			var message protocol.TerminalEnvelope
			if err := json.Unmarshal(payload, &message); err != nil {
				continue
			}
			switch message.Type {
			case string(protocol.TerminalClientMessageTypeResize):
				var resize protocol.TerminalResize
				if err := json.Unmarshal(message.Data, &resize); err != nil {
					continue
				}
				r.resizeTerminal(resize.Cols, resize.Rows)
			case string(protocol.TerminalClientMessageTypeInput):
				var input protocol.TerminalInput
				if err := json.Unmarshal(message.Data, &input); err != nil {
					continue
				}
				if input.Data == "" {
					continue
				}
				if err := r.writeTerminalInput([]byte(input.Data)); err != nil {
					closeDone()
					return
				}
			case string(protocol.TerminalClientMessageTypePing):
				var ping protocol.TerminalPing
				if len(message.Data) > 0 {
					_ = json.Unmarshal(message.Data, &ping)
				}
				onPing(ping)
			case string(protocol.TerminalClientMessageTypeAuthResponse):
				var response protocol.TerminalAuthResponse
				if err := json.Unmarshal(message.Data, &response); err != nil {
					continue
				}
				r.resolvePrompt(response)
			case string(protocol.TerminalClientMessageTypeHostKeyResponse):
				var response protocol.TerminalHostKeyResponse
				if err := json.Unmarshal(message.Data, &response); err != nil {
					continue
				}
				r.resolveHostKeyPrompt(response)
			case string(protocol.TerminalClientMessageTypeFetchCompletionData):
				var options protocol.TerminalFetchCompletionData
				if len(message.Data) > 0 {
					_ = json.Unmarshal(message.Data, &options)
				}
				onFetchCompletionData(options)
			}
		}
	}
}

func (r *desktopGatewayTerminalRuntime) setTerminalIO(stdin io.Writer, session *ssh.Session) {
	var pending *protocol.TerminalResize

	r.terminalMu.Lock()
	r.stdin = stdin
	r.session = session
	if r.pendingResize != nil {
		resize := *r.pendingResize
		pending = &resize
		r.pendingResize = nil
	}
	r.terminalMu.Unlock()

	if pending != nil {
		if err := session.WindowChange(pending.Rows, pending.Cols); err != nil {
			log.Printf("desktop terminal pending resize failed: %v", err)
		}
	}
}

func (r *desktopGatewayTerminalRuntime) clearTerminalIO() {
	r.terminalMu.Lock()
	r.stdin = nil
	r.session = nil
	r.terminalMu.Unlock()
}

func (r *desktopGatewayTerminalRuntime) terminalSize(cols int, rows int) (int, int) {
	cols = normalizeTerminalCols(cols)
	rows = normalizeTerminalRows(rows)

	r.terminalMu.Lock()
	defer r.terminalMu.Unlock()
	if r.pendingResize != nil {
		cols = normalizeTerminalCols(r.pendingResize.Cols)
		rows = normalizeTerminalRows(r.pendingResize.Rows)
	}
	return cols, rows
}

func (r *desktopGatewayTerminalRuntime) resizeTerminal(cols int, rows int) {
	cols = normalizeTerminalCols(cols)
	rows = normalizeTerminalRows(rows)

	r.terminalMu.Lock()
	session := r.session
	if session == nil {
		r.pendingResize = &protocol.TerminalResize{Cols: cols, Rows: rows}
		r.terminalMu.Unlock()
		return
	}
	r.terminalMu.Unlock()

	if err := session.WindowChange(rows, cols); err != nil {
		log.Printf("desktop terminal resize failed: %v", err)
	}
}

func (r *desktopGatewayTerminalRuntime) writeTerminalInput(payload []byte) error {
	r.terminalMu.Lock()
	stdin := r.stdin
	r.terminalMu.Unlock()
	if stdin == nil {
		return nil
	}

	r.stdinMu.Lock()
	defer r.stdinMu.Unlock()
	_, err := stdin.Write(payload)
	return err
}
