// Package terminalwire implements the transport-independent parts of the
// EasySSH terminal protocol. Hosts own socket writes, lifetimes and SSH access.
package terminalwire

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"sync/atomic"
	"time"

	"github.com/easyssh/shared/protocol"
)

// CopyOutput hands a borrowed slice to write for each binary frame. Readers may
// deliver a final chunk and io.EOF in *one* call. Deliver that chunk first.
func CopyOutput(src io.Reader, write func([]byte) error) error {
	buf := make([]byte, 32*1024)
	for {
		n, err := src.Read(buf)
		if n > 0 {
			if writeErr := write(buf[:n]); writeErr != nil {
				return fmt.Errorf("write terminal frame: %w", writeErr)
			}
		}
		if errors.Is(err, io.EOF) {
			return nil
		}
		if err != nil {
			return fmt.Errorf("read terminal output: %w", err)
		}
	}
}

// Each terminal has one Latency. Its zero value is ready to use.
// A sample and its timestamp are published together, never as independent atomics.
type Latency struct {
	pending atomic.Bool
	last    atomic.Pointer[latencySample]
}

type latencySample struct {
	value int64
	at    time.Time
}

const latencyInterval = 15 * time.Second

// Refresh never waits on SSH. The host starts the worker, so it can cancel it
// and account for outstanding goroutines during shutdown. Failed probes leave
// the previous sample intact and may be retried on the next ping.
func (p *Latency) Refresh(spawn func(func()), measure func() (time.Duration, error)) {
	if !p.pending.CompareAndSwap(false, true) {
		return
	}
	if prev := p.last.Load(); prev != nil && time.Since(prev.at) < latencyInterval {
		p.pending.Store(false)
		return
	}
	spawn(func() {
		defer p.pending.Store(false)
		value, err := measure()
		if err == nil && value >= 0 {
			p.last.Store(&latencySample{value.Milliseconds(), time.Now()})
		}
	})
}

// Pong echoes the client ID and timestamp even before SSH has connected.
// Refresh only after sending this frame: a probe must not inflate socket RTT.
func (p *Latency) Pong(ping protocol.TerminalPing) protocol.TerminalEnvelope {
	now := time.Now().UnixMilli()
	out := protocol.TerminalPong{ID: &ping.ID, TS: &ping.TS, ServerRecvTS: &now}
	if sample := p.last.Load(); sample != nil {
		at, ms := sample.at.UnixMilli(), sample.value
		out.SSHLatencyMeasuredAt = &at
		out.SSHLatencyMs = &ms
	}
	sendTS := time.Now().UnixMilli()
	out.ServerSendTS = &sendTS
	data, _ := json.Marshal(out)
	return protocol.TerminalEnvelope{Type: string(protocol.TerminalServerMessageTypePong), Data: data}
}
