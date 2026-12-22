package app

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"

	"github.com/easyssh/shared/protocol"
	"github.com/easyssh/shared/syncdata"
	"github.com/google/uuid"
)

func TestReauthorizationRetainsOnlyPreviouslyEnabledAndStillGrantedScopes(t *testing.T) {
	s := newDesktopSyncTestService(t)
	instance, owner := uuid.New(), uuid.New()
	space := uuid.NewSHA1(instance, []byte(owner.String())).String()
	grants := syncdata.SyncScopes{Credentials: true, AIConfig: true, Sessions: true}
	remote := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if r.URL.Path == "/api/v1/sync/device/disconnect" {
			_, _ = w.Write([]byte(`{"disconnected":true}`))
			return
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"space_id": space, "instance_id": instance, "user_id": owner, "account_name": "account", "protocol": syncdata.ConfigurationProtocol, "grants": grants})
	}))
	defer remote.Close()
	token := "ess_sync_" + "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
	if err := s.connect(remote.URL, token); err != nil {
		t.Fatal(err)
	}
	if err := s.SetScopes(syncdata.SyncScopes{Credentials: true, Sessions: true}); err != nil {
		t.Fatal(err)
	}
	if revoked, err := s.Disconnect(); err != nil || !revoked {
		t.Fatalf("disconnect: %v %v", revoked, err)
	}
	grants.Credentials = false
	if err := s.connect(remote.URL, token); err != nil {
		t.Fatal(err)
	}
	state, err := s.Load()
	if err != nil {
		t.Fatal(err)
	}
	if state.Scopes != (syncdata.SyncScopes{Sessions: true}) {
		t.Fatalf("reauthorization changed enabled scopes incorrectly: %+v", state.Scopes)
	}
}

func TestDesktopSyncOrderPreservesUnenrolledServerSlots(t *testing.T) {
	s := newDesktopSyncTestService(t)
	space := uuid.NewString()
	activateSyncTestSpace(t, s, space)
	localIDs := []string{uuid.NewString(), uuid.NewString(), uuid.NewString()}
	for index, id := range localIDs {
		if _, err := s.servers.db.Exec(`INSERT INTO desktop_servers(id,name,host,username,sort_order,created_at,updated_at) VALUES(?,'server','example.test','user',?,'','')`, id, index); err != nil {
			t.Fatal(err)
		}
		if _, err := s.servers.db.Exec("INSERT INTO desktop_server_auth(server_id,auth_method) VALUES(?,'password')", id); err != nil {
			t.Fatal(err)
		}
	}
	if err := s.Enroll(space, []string{"server/" + localIDs[0], "server/" + localIDs[2]}); err != nil {
		t.Fatal(err)
	}
	state, err := s.Load()
	if err != nil {
		t.Fatal(err)
	}
	remoteIDs, err := syncdata.OrderedServers(state.Snapshot)
	if err != nil || len(remoteIDs) != 2 {
		t.Fatalf("enrolled order: %v %v", remoteIDs, err)
	}
	state.Snapshot[syncdata.ServerOrderKey]["ids"] = syncdata.JSON([]string{remoteIDs[1], remoteIDs[0]})
	saved, err := s.save(DesktopSyncSave{Revision: state.Revision, Hash: state.Hash, Snapshot: state.Snapshot})
	if err != nil || !saved {
		t.Fatalf("save reordered snapshot: %v %v", saved, err)
	}
	rows, err := s.servers.db.Query("SELECT id FROM desktop_servers ORDER BY sort_order ASC, created_at ASC, id ASC")
	if err != nil {
		t.Fatal(err)
	}
	var actual []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			t.Fatal(err)
		}
		actual = append(actual, id)
	}
	err = rows.Err()
	rows.Close()
	if err != nil {
		t.Fatal(err)
	}
	want := []string{localIDs[2], localIDs[1], localIDs[0]}
	if !reflect.DeepEqual(actual, want) {
		t.Fatalf("server positions: got %v, want %v", actual, want)
	}
	// A local reorder during an exchange must invalidate the earlier snapshot.
	stale, err := s.Load()
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.servers.db.Exec("UPDATE desktop_servers SET sort_order=-1 WHERE id=?", localIDs[0]); err != nil {
		t.Fatal(err)
	}
	if saved, err := s.save(DesktopSyncSave{Revision: stale.Revision, Hash: stale.Hash, Snapshot: stale.Snapshot}); err != nil || saved {
		t.Fatalf("accepted response after local reorder: %v %v", saved, err)
	}
}

func newDesktopSyncTestService(t *testing.T) *DesktopSyncService {
	t.Helper()
	servers := newSSHKeyTestService(t)
	if err := configureDesktopDatabase(servers.db); err != nil {
		t.Fatal(err)
	}
	if err := configureDesktopDatabase(servers.db); err != nil {
		t.Fatal(err)
	}
	return &DesktopSyncService{servers: servers, scripts: &DesktopScriptService{db: servers.db}, ai: &DesktopAIService{db: servers.db, desktopRemoteTools: desktopRemoteTools{serverService: servers}}}
}
func activateSyncTestSpace(t *testing.T, s *DesktopSyncService, space string) {
	t.Helper()
	_, err := s.servers.db.Exec(`INSERT OR IGNORE INTO desktop_sync_spaces(id,instance_id,user_id,account_name,server_url) VALUES(?,?,?,?,?)`, space, uuid.NewString(), uuid.NewString(), "same display name", "https://example.test")
	if err != nil {
		t.Fatal(err)
	}
	_, err = s.servers.db.Exec(`UPDATE desktop_sync_state SET space_id=?,token='test',enabled=1,revision=revision+1 WHERE id=1`, space)
	if err != nil {
		t.Fatal(err)
	}
}

func TestDesktopSyncEnrollmentAndAccountIsolation(t *testing.T) {
	s := newDesktopSyncTestService(t)
	a, b := uuid.NewString(), uuid.NewString()
	localID := uuid.NewString()
	_, err := s.servers.db.Exec(`INSERT INTO desktop_servers(id,name,host,username,created_at,updated_at) VALUES(?,'local','example.test','user','','')`, localID)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.servers.db.Exec("INSERT INTO desktop_server_auth(server_id,auth_method,password) VALUES(?,'password','local-secret')", localID); err != nil {
		t.Fatal(err)
	}
	activateSyncTestSpace(t, s, a)
	state, err := s.Load()
	if err != nil {
		t.Fatal(err)
	}
	if syncConfigurationCount(state.Snapshot) != 0 {
		t.Fatal("login enrolled local data implicitly")
	}
	if err := s.Enroll(a, []string{"server/" + localID}); err != nil {
		t.Fatal(err)
	}
	old, err := s.Load()
	if err != nil {
		t.Fatal(err)
	}
	if syncConfigurationCount(old.Snapshot) != 1 {
		t.Fatal("explicit enrollment missing")
	}
	activateSyncTestSpace(t, s, b)
	current, err := s.Load()
	if err != nil {
		t.Fatal(err)
	}
	if syncConfigurationCount(current.Snapshot) != 0 {
		t.Fatal("new account inherited previous space data")
	}
	saved, err := s.save(DesktopSyncSave{Revision: old.Revision, Hash: old.Hash, Document: "stale"})
	if err != nil || saved {
		t.Fatalf("accepted stale account response: %v", err)
	}
	if err := s.Enroll(a, []string{"server/" + localID}); err == nil {
		t.Fatal("accepted stale account selection")
	}
	if err := s.Enroll(b, []string{"server/" + localID}); err != nil {
		t.Fatal(err)
	}
	var owner, copyID, password string
	if err := s.servers.db.QueryRow(`SELECT space_id FROM desktop_sync_records WHERE local_id=?`, localID).Scan(&owner); err != nil {
		t.Fatal(err)
	}
	if owner != a {
		t.Fatal("migration reassigned original record")
	}
	if err := s.servers.db.QueryRow(`SELECT s.id,s.password FROM desktop_server_details s JOIN desktop_sync_records m ON m.local_id=s.id WHERE m.space_id=?`, b).Scan(&copyID, &password); err != nil {
		t.Fatal(err)
	}
	if copyID == localID || password != "" {
		t.Fatal("cross-account copy reused record identity or credentials")
	}
}

func TestDesktopSyncEnrollmentCopiesJumpChain(t *testing.T) {
	s := newDesktopSyncTestService(t)
	source, destination := uuid.NewString(), uuid.NewString()
	activateSyncTestSpace(t, s, source)
	var keys []string
	parent := ""
	for _, name := range []string{"gateway", "relay", "target"} {
		server, err := s.servers.Create(protocol.ServerCreate{
			Name: name, Host: name + ".test", Username: "user", AuthMethod: "password", JumpServerID: parent,
		})
		if err != nil {
			t.Fatal(err)
		}
		parent = server.ID.String()
		keys = append(keys, "server/"+parent)
	}
	if err := s.Enroll(source, keys); err != nil {
		t.Fatal(err)
	}
	activateSyncTestSpace(t, s, destination)
	if err := s.Enroll(destination, []string{keys[2]}); err == nil || !strings.Contains(err.Error(), "relay") {
		t.Fatalf("expected missing relay in enrollment error, got %v", err)
	}
	if err := s.Enroll(destination, []string{keys[2], keys[1], keys[0]}); err != nil {
		t.Fatal(err)
	}
	state, err := s.Load()
	if err != nil {
		t.Fatal(err)
	}
	ids := map[string]string{}
	jumps := map[string]string{}
	for key, record := range state.Snapshot {
		id, ok := strings.CutPrefix(key, "server/")
		if !ok {
			continue
		}
		connection, err := syncdata.ParseConnection(record["connection"])
		if err != nil {
			t.Fatal(err)
		}
		ids[record["name"]] = id
		jumps[record["name"]] = connection.JumpServerID
	}
	if syncConfigurationCount(state.Snapshot) != 3 || len(ids) != 3 ||
		jumps["target"] != ids["relay"] || jumps["relay"] != ids["gateway"] || jumps["gateway"] != "" {
		t.Fatalf("unexpected copied route: ids=%v jumps=%v", ids, jumps)
	}
}

func TestDesktopSyncRejectsChangesMadeDuringExchange(t *testing.T) {
	s := newDesktopSyncTestService(t)
	space, id := uuid.NewString(), uuid.NewString()
	activateSyncTestSpace(t, s, space)
	_, err := s.servers.db.Exec(`INSERT INTO desktop_scripts(id,name,content,language,created_at,updated_at) VALUES(?,'script','echo before','bash','','')`, id)
	if err != nil {
		t.Fatal(err)
	}
	if err := s.Enroll(space, []string{"script/" + id}); err != nil {
		t.Fatal(err)
	}
	state, err := s.Load()
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.servers.db.Exec(`UPDATE desktop_scripts SET content='echo edited' WHERE id=?`, id); err != nil {
		t.Fatal(err)
	}
	saved, err := s.save(DesktopSyncSave{Revision: state.Revision, Hash: state.Hash, Document: "stale", Snapshot: state.Snapshot})
	if err != nil || saved {
		t.Fatalf("overwrote concurrent local edit: %v", err)
	}
	var content string
	if err := s.servers.db.QueryRow(`SELECT content FROM desktop_scripts WHERE id=?`, id).Scan(&content); err != nil {
		t.Fatal(err)
	}
	if content != "echo edited" {
		t.Fatal("concurrent edit was lost")
	}
	if err := s.SetScopes(syncdata.SyncScopes{AIConfig: true}); err == nil {
		t.Fatal("enabled scope without device grant")
	}
}

func TestDesktopAISessionKeepsOriginalConfigurationSpace(t *testing.T) {
	s := newDesktopSyncTestService(t)
	a, b := uuid.NewString(), uuid.NewString()
	for space, key := range map[string]string{"local": "local-key", a: "account-a-key", b: "account-b-key"} {
		encrypted, err := encryptDesktopCredential(key, "desktop_ai_config", space, "api_key")
		if err != nil {
			t.Fatal(err)
		}
		if _, err := s.servers.db.Exec(`INSERT INTO desktop_ai_config(id,api_key,updated_at) VALUES(?,?,'')`, space, encrypted); err != nil {
			t.Fatal(err)
		}
	}
	activateSyncTestSpace(t, s, a)
	for id, space := range map[string]string{"old-session": a, "local-session": "local"} {
		if _, err := s.servers.db.Exec(`INSERT INTO desktop_ai_sessions(id,config_space_id,created_at,updated_at) VALUES(?,?,'','')`, id, space); err != nil {
			t.Fatal(err)
		}
	}
	activateSyncTestSpace(t, s, b)
	for id, want := range map[string]string{"old-session": "account-a-key", "local-session": "local-key"} {
		config, err := s.ai.loadSessionConfig(id)
		if err != nil {
			t.Fatal(err)
		}
		if config.APIKey != want {
			t.Fatalf("%s used another account's API key", id)
		}
	}
	config, err := s.ai.loadConfig()
	if err != nil {
		t.Fatal(err)
	}
	if config.APIKey != "account-b-key" {
		t.Fatal("new sessions did not use current space")
	}
}

// Count only enrolled configuration records, excluding order and key metadata.
func syncConfigurationCount(snapshot syncdata.Snapshot) int {
	count := 0
	for key := range snapshot {
		if strings.HasPrefix(key, "server/") || strings.HasPrefix(key, "script/") || strings.HasPrefix(key, "group/") {
			count++
		}
	}
	return count
}
