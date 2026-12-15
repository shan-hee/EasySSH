package app

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"sync"

	"github.com/easyssh/shared/sftputil"
)

type DesktopSFTPService struct {
	desktopOperationRegistry
	serverService *DesktopServerService
	activity      *ActivityLogService
	taskCenter    *DesktopTaskService

	desktopFileTasks
	desktopFileSessions
}

func NewDesktopSFTPService(serverService *DesktopServerService, taskCenter *DesktopTaskService, activity *ActivityLogService) *DesktopSFTPService {
	service := &DesktopSFTPService{
		serverService: serverService,
		activity:      activity,
		taskCenter:    taskCenter,

		desktopFileTasks:    desktopFileTasks{tasks: make(map[string]*desktopSFTPTask)},
		desktopFileSessions: desktopFileSessions{authenticatedSSH: make(map[string]*desktopSFTPAuthenticatedSSHClient)},
	}
	if taskCenter != nil {
		for _, taskType := range []string{"sftp_upload", "sftp_download", "sftp_transfer", "sftp_recursive_delete", "sftp_delete", "sftp_mkdir", "sftp_rename", "sftp_chmod", "sftp_write"} {
			taskCenter.registerHandler(taskType, service)
		}
	}
	return service
}

func (s *DesktopSFTPService) Authenticate(input DesktopSFTPAuthenticateInput) error {
	ctx, done, operationErr := s.beginOperation(context.Background())
	if operationErr != nil {
		return operationErr
	}
	defer done()
	serverID := strings.TrimSpace(input.ServerID)
	if serverID == "" {
		return errors.New("server id is required")
	}
	input.AuthMethod = normalizeDesktopServerAuthMethod(input.AuthMethod)
	if !input.AuthMethod.IsValid() {
		return fmt.Errorf("unsupported auth method: %s", input.AuthMethod)
	}

	credential := DesktopSSHCredential{
		AuthMethod:           input.AuthMethod,
		Secret:               input.Secret,
		Password:             input.Password,
		PrivateKey:           input.PrivateKey,
		PrivateKeyPassphrase: input.PrivateKeyPassphrase,
	}
	_, closer, err := s.openClientWithCredentialContext(ctx, serverID, &credential)
	if err != nil {
		return err
	}
	closer()

	s.clearAuthenticatedSSHClient(serverID)
	return nil
}

func (s *DesktopSFTPService) CancelUploadTask(taskID string) error {
	return s.cancelTask(taskID, desktopSFTPTaskUpload)
}

func (s *DesktopSFTPService) CancelTransfer(taskID string) error {
	return s.cancelAnyTask(taskID)
}

func (s *DesktopSFTPService) CloseConnection(serverID string) error {
	serverID = strings.TrimSpace(serverID)
	if serverID == "" {
		return nil
	}

	s.serverService.clearTemporaryCredential(serverID)
	s.clearAuthenticatedSSHClient(serverID)
	return nil
}

func desktopNonNilContext(ctx context.Context) context.Context {
	if ctx == nil {
		return context.Background()
	}
	return ctx
}

func desktopSFTPContextCloser(ctx context.Context, closer func()) func() {
	var once sync.Once
	closeOnce := func() error { once.Do(closer); return nil }
	stop := sftputil.CloseOnCancel(desktopNonNilContext(ctx), closeOnce)
	return func() { _ = closeOnce(); stop() }
}

func desktopSFTPBatchError(remotePath string, err error) DesktopSFTPBatchOperationError {
	message := err.Error()
	return DesktopSFTPBatchOperationError{
		Path:    remotePath,
		Error:   message,
		Message: message,
	}
}

func firstNonEmptyDesktopSFTP(values ...string) string {
	for _, value := range values {
		if strings.TrimSpace(value) != "" {
			return value
		}
	}
	return ""
}
