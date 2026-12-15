package app

import (
	"context"
	"encoding/json"
	"log"
	"time"

	"github.com/easyssh/shared/protocol"
	"github.com/easyssh/shared/sshutil"
	"golang.org/x/crypto/ssh"
)

func (g *DesktopGateway) sendTerminalCompletionData(
	ctx context.Context,
	runtime *desktopGatewayTerminalRuntime,
	client *ssh.Client,
	options protocol.TerminalFetchCompletionData,
) {
	includeHistory := true
	if options.IncludeHistory != nil {
		includeHistory = *options.IncludeHistory
	}
	includeScripts := true
	if options.IncludeScripts != nil {
		includeScripts = *options.IncludeScripts
	}

	history := []string{}
	if includeHistory && client != nil {
		remoteHistory, err := sshutil.FetchCompletionHistory(ctx, client)
		if err != nil {
			log.Printf("failed to load desktop remote completion history: %v", err)
		} else {
			history = remoteHistory
		}
	}

	scripts := []protocol.TerminalCompletionScript{}
	if includeScripts && g.scriptService != nil {
		result, err := g.scriptService.List(DesktopScriptListParams{
			Page:  1,
			Limit: 1000,
		})
		if err != nil {
			log.Printf("failed to load desktop completion scripts: %v", err)
		} else {
			scripts = make([]protocol.TerminalCompletionScript, 0, len(result.Data))
			for _, script := range result.Data {
				scripts = append(scripts, protocol.TerminalCompletionScript{
					Name:        script.Name,
					Content:     script.Content,
					Description: script.Description,
					Executions:  script.Executions,
					Tags:        script.Tags,
				})
			}
		}
	}

	data, _ := json.Marshal(protocol.TerminalCompletionData{
		History:   history,
		Scripts:   scripts,
		Timestamp: time.Now().UnixMilli(),
	})
	_ = runtime.writeJSON(ctx, protocol.TerminalEnvelope{
		Type: string(protocol.TerminalServerMessageTypeCompletionData),
		Data: data,
	})
}
