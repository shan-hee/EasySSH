package app

import (
	"errors"
	"strings"
	"sync"
	"time"

	"golang.org/x/crypto/ssh"
)

type desktopSFTPAuthenticatedSSHClient struct {
	client          *ssh.Client
	close           func()
	authenticatedAt time.Time
	revision        int64
	users           int
	idleTimer       *time.Timer
	idleGeneration  uint64
	idleSFTP        []*desktopSFTPBrowserClient
}

// desktopFileSessions owns the authenticated-client lease table. Network
// close callbacks run outside authenticatedMu. When both locks are needed,
// the service must acquire operationMu before authenticatedMu.
type desktopFileSessions struct {
	authenticatedMu      sync.Mutex
	authenticatedVersion uint64
	authenticatedSSH     map[string]*desktopSFTPAuthenticatedSSHClient
}

func (s *DesktopSFTPService) setAuthenticatedSSHClient(serverID string, client *ssh.Client, closeClient func(), revision int64, version uint64) error {
	s.operationMu.Lock()
	if s.stopping {
		s.operationMu.Unlock()
		closeClient()
		return errors.New("file service is stopping")
	}
	s.authenticatedMu.Lock()
	if version != s.authenticatedVersion {
		s.authenticatedMu.Unlock()
		s.operationMu.Unlock()
		closeClient()
		return errors.New("file connection was invalidated during authentication; reconnect")
	}
	s.authenticatedVersion++
	existing := s.authenticatedSSH[serverID]
	if existing != nil && existing.idleTimer != nil {
		existing.idleTimer.Stop()
	}
	entry := &desktopSFTPAuthenticatedSSHClient{client: client, close: closeClient, authenticatedAt: time.Now(), revision: revision}
	s.authenticatedSSH[serverID] = entry
	s.operationWG.Add(1)
	go func() { defer s.operationWG.Done(); s.watchAuthenticatedSSHClient(serverID, entry) }()
	s.scheduleAuthenticatedSSHExpiry(serverID, entry)
	s.authenticatedMu.Unlock()
	s.operationMu.Unlock()
	if existing != nil {
		existing.close()
	}
	return nil
}

// 调用方持锁；仅在没有进行中的文件操作时回收空闲连接。
func (s *desktopFileSessions) scheduleAuthenticatedSSHExpiry(serverID string, entry *desktopSFTPAuthenticatedSSHClient) {
	entry.idleGeneration++
	generation := entry.idleGeneration
	entry.idleTimer = time.AfterFunc(5*time.Minute, func() {
		s.authenticatedMu.Lock()
		if s.authenticatedSSH[serverID] != entry || entry.users != 0 || entry.idleGeneration != generation {
			s.authenticatedMu.Unlock()
			return
		}
		delete(s.authenticatedSSH, serverID)
		s.authenticatedMu.Unlock()
		entry.close()
	})
}

func (s *desktopFileSessions) acquireAuthenticatedSSHClient(serverID string, revision int64) (*ssh.Client, func(), bool) {
	s.authenticatedMu.Lock()
	entry := s.authenticatedSSH[serverID]
	if entry == nil || entry.client == nil {
		s.authenticatedMu.Unlock()
		return nil, nil, false
	}
	if entry.revision != revision {
		delete(s.authenticatedSSH, serverID)
		s.authenticatedVersion++
		if entry.idleTimer != nil {
			entry.idleTimer.Stop()
		}
		s.authenticatedMu.Unlock()
		entry.close()
		return nil, nil, false
	}
	release := s.retainAuthenticatedSSHClient(serverID, entry)
	s.authenticatedMu.Unlock()
	return entry.client, release, true
}

// 调用方持锁；释放函数只归还一次引用。
func (s *desktopFileSessions) retainAuthenticatedSSHClient(serverID string, entry *desktopSFTPAuthenticatedSSHClient) func() {
	entry.users++
	entry.idleGeneration++
	if entry.idleTimer != nil {
		entry.idleTimer.Stop()
	}
	var once sync.Once
	return func() {
		once.Do(func() {
			s.authenticatedMu.Lock()
			defer s.authenticatedMu.Unlock()
			entry.users--
			if s.authenticatedSSH[serverID] == entry && entry.users == 0 {
				s.scheduleAuthenticatedSSHExpiry(serverID, entry)
			}
		})
	}
}

func (s *desktopFileSessions) clearAuthenticatedSSHClient(serverID string) {
	serverID = strings.TrimSpace(serverID)
	if serverID == "" {
		return
	}

	s.authenticatedMu.Lock()
	s.authenticatedVersion++
	entry := s.authenticatedSSH[serverID]
	delete(s.authenticatedSSH, serverID)
	if entry != nil && entry.idleTimer != nil {
		entry.idleTimer.Stop()
	}
	s.authenticatedMu.Unlock()

	if entry != nil && entry.client != nil {
		entry.close()
	}
}
