package ws

import (
	"encoding/json"
	"log"
	"time"

	"github.com/easyssh/server/internal/domain/completion"
	sshDomain "github.com/easyssh/server/internal/domain/ssh"
	"github.com/easyssh/shared/protocol"
)

func (tc *terminalConnection) sendCompletionData(session *sshDomain.Session, fetchReq protocol.TerminalFetchCompletionData) {

	// 获取SSH客户端
	sshClient := session.Client.GetRawConnection()
	if sshClient == nil {
		log.Printf("SSH client not available for completion data")
		return
	}

	fetchOpts := completion.FetchOptions{
		IncludeHistory: true,
		IncludeScripts: true,
	}

	if fetchReq.IncludeHistory != nil {
		fetchOpts.IncludeHistory = *fetchReq.IncludeHistory
	}
	if fetchReq.IncludeScripts != nil {
		fetchOpts.IncludeScripts = *fetchReq.IncludeScripts
	}
	// 获取补全数据（传递 serverID 以区分不同服务器）
	completionData, err := tc.handler.completionService.FetchCompletionData(
		tc.ctx,
		sshClient,
		tc.serverUUID,
		fetchOpts,
	)
	if err != nil {
		log.Printf("Failed to fetch completion data: %v", err)
		// 使用安全写入发送错误
		errMsg := protocol.TerminalError{
			Error:   "completion_fetch_failed",
			Message: err.Error(),
		}
		errData, _ := json.Marshal(errMsg)
		if writeErr := tc.writeJSON(protocol.TerminalEnvelope{
			Type: string(protocol.TerminalServerMessageTypeError),
			Data: errData,
		}); writeErr != nil {
			log.Printf("Error sending error message: %v", writeErr)
		}
		return
	}

	// 设置时间戳
	completionData.Timestamp = time.Now().UnixMilli()

	// 发送补全数据
	var scripts []protocol.TerminalCompletionScript
	if completionData.Scripts != nil {
		scripts = make([]protocol.TerminalCompletionScript, len(completionData.Scripts))
		for i, script := range completionData.Scripts {
			scripts[i] = protocol.TerminalCompletionScript{
				Name:        script.Name,
				Content:     script.Content,
				Description: script.Description,
				Executions:  script.Executions,
				Tags:        script.Tags,
			}
		}
	}
	responseData, _ := json.Marshal(protocol.TerminalCompletionData{
		History:   completionData.History,
		Scripts:   scripts,
		Timestamp: completionData.Timestamp,
	})

	// 使用安全写入
	if err := tc.writeJSON(protocol.TerminalEnvelope{
		Type: string(protocol.TerminalServerMessageTypeCompletionData),
		Data: responseData,
	}); err != nil {
		log.Printf("Error sending completion data: %v", err)
		return
	}

	log.Printf("Sent completion data: %d history, %d scripts",
		len(completionData.History), len(completionData.Scripts))

}
