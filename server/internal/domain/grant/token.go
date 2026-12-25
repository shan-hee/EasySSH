package grant

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/easyssh/server/internal/access"
	"github.com/easyssh/server/internal/domain/operationrecord"
	"github.com/easyssh/shared/protocol"
	crypto "github.com/easyssh/shared/secretcrypto"
	"github.com/google/uuid"
	"gorm.io/gorm"
)

// ErrTokenNotStored marks a token issued before encrypted copies were kept; only
// its hash exists, so it can be viewed only after a rotation.
var ErrTokenNotStored = errors.New("token was issued before it could be viewed; rotate it to view the new value")

// AutomationToken is an independent machine credential. Its stable ID is used
// as the execution session ID, reusing Grant authorization without changing the
// existing browser/desktop session schema or its constraints.
type AutomationToken struct {
	SessionID    uuid.UUID  `gorm:"type:char(36);primaryKey" json:"id"`
	Name         string     `gorm:"size:100;not null" json:"name"`
	GrantID      uuid.UUID  `gorm:"type:char(36);not null" json:"grant_id"`
	GrantVersion int64      `gorm:"not null" json:"-"`
	TokenHash    string     `gorm:"size:64;uniqueIndex;not null" json:"-"`
	CreatedAt    time.Time  `gorm:"not null" json:"created_at"`
	LastSeenAt   time.Time  `gorm:"not null" json:"last_used_at"`
	StartsAt     *time.Time `json:"starts_at"`
	ExpiresAt    *time.Time `json:"expires_at"`
	RevokedAt    *time.Time `json:"revoked_at"`
	// Encrypted with the instance key, like saved server credentials, so the
	// owner can view the token again. Authentication still uses only the hash.
	TokenCipher *string `json:"-"`
}

func (AutomationToken) TableName() string { return "automation_tokens" }
func (t AutomationToken) executionSession() Session {
	session := Session{ID: t.SessionID, GrantID: t.GrantID, GrantVersion: t.GrantVersion, ClientKind: "automation", CreatedAt: t.CreatedAt, LastSeenAt: t.LastSeenAt, RevokedAt: t.RevokedAt}
	if t.ExpiresAt != nil {
		session.ExpiresAt = *t.ExpiresAt
	}
	return session
}

type TokenView struct {
	SessionID  uuid.UUID  `json:"id"`
	Name       string     `json:"name"`
	GrantID    uuid.UUID  `json:"grant_id"`
	GrantName  string     `json:"grant_name"`
	CreatedAt  time.Time  `json:"created_at"`
	LastSeenAt *time.Time `json:"last_used_at"`
	StartsAt   *time.Time `json:"starts_at"`
	ExpiresAt  *time.Time `json:"expires_at"`
	RevokedAt  *time.Time `json:"revoked_at"`
	Active     bool       `json:"active"`
	Scheduled  bool       `json:"scheduled"`
	// Viewable is false for tokens issued before encrypted copies were kept.
	Viewable bool `json:"viewable"`
	// Editable tokens own their grant; tokens bound to a share grant follow it.
	Editable bool `json:"editable"`
}
type CreateTokenInput struct {
	Name          string                     `json:"name"`
	GrantID       uuid.UUID                  `json:"grant_id"`
	StartsAt      *time.Time                 `json:"starts_at"`
	ExpiresAt     *time.Time                 `json:"expires_at"`
	LongLived     bool                       `json:"long_lived"`
	Authorization *protocol.CreateGrantInput `json:"authorization,omitempty"`
}

// Scheduled tokens reserve capacity before they become active.
const validTokenSQL = `t.revoked_at IS NULL AND (t.expires_at IS NULL OR t.expires_at > ?)
	AND g.revoked_at IS NULL AND t.grant_version = g.version AND (g.expires_at IS NULL OR g.expires_at > ?)`

func tokenExpiry(expires *time.Time, longLived bool, now time.Time) (*time.Time, error) {
	if longLived != (expires == nil) {
		return nil, invalidRequest("specify either a token expiry or long_lived")
	}
	if longLived {
		return nil, nil
	}
	if !expires.After(now) || expires.After(now.Add(366*24*time.Hour)) {
		return nil, invalidRequest("token expiry must be in the future and within one year")
	}
	utc := expires.UTC()
	return &utc, nil
}

func (s *Service) CreateToken(ctx context.Context, scope access.Scope, input CreateTokenInput) (TokenView, string, error) {
	var view TokenView
	if err := scope.RequireOwner(ctx, protocol.GrantsManage); err != nil {
		return view, "", err
	}
	input.Name = strings.TrimSpace(input.Name)
	now := time.Now().UTC()
	if input.Name == "" || len(input.Name) > 100 || (input.GrantID == uuid.Nil) == (input.Authorization == nil) {
		return view, "", invalidRequest("a token needs a name and one grant source")
	}
	if input.StartsAt != nil {
		start := input.StartsAt.UTC()
		if input.ExpiresAt != nil && !start.Before(*input.ExpiresAt) {
			return view, "", invalidRequest("activation must precede expiry")
		}
		if start.After(now) {
			input.StartsAt = &start
		} else {
			input.StartsAt = nil
		}
	}
	if input.Authorization != nil {
		input.Authorization.Name = input.Name
		input.Authorization.ExpiresAt = input.ExpiresAt
		input.Authorization.LongLived = input.LongLived
		if err := normalizeRequestFor(input.Authorization, now, true); err != nil {
			return view, "", err
		}
		input.ExpiresAt = input.Authorization.ExpiresAt
	} else {
		expiry, err := tokenExpiry(input.ExpiresAt, input.LongLived, now)
		if err != nil {
			return view, "", err
		}
		input.ExpiresAt = expiry
	}
	id := uuid.New()
	token, cipher, err := s.newToken(id)
	if err != nil {
		return view, "", err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var g Grant
		if input.Authorization != nil {
			req := input.Authorization
			// Separate, undisclosed entropy: the machine credential cannot become a share link.
			secret, err := randomSecret()
			if err != nil {
				return err
			}
			contextScopes := protocol.ContextScopes{Server: true}
			if req.ContextScopes != nil {
				contextScopes = *req.ContextScopes
			}
			g = Grant{ID: uuid.New(), PublicID: uuid.NewString(), SecretHash: digest(secret), Name: input.Name, Version: 1, Purpose: "automation", DefaultContent: req.DefaultContent, ExpiresAt: input.ExpiresAt, MaxSessions: req.MaxSessions, MaxConnections: req.MaxConnections, ContextScopes: contextScopes, UploadLimit: req.UploadLimit, DownloadLimit: req.DownloadLimit, AIRequestLimit: req.AIRequestLimit, CreatedAt: now, UpdatedAt: now}
			if err := tx.Create(&g).Error; err != nil {
				return err
			}
			if err := s.writeResources(ctx, tx, g.ID, req.Resources, nil); err != nil {
				return err
			}
			if err := recordGrantConfiguration(tx, scope.Actor(), g, "grant_create", []string{"created"}, nil); err != nil {
				return err
			}
		} else if err := tx.First(&g, "id = ?", input.GrantID).Error; err != nil {
			return err
		}
		if err := activeGrant(g, now); err != nil {
			return err
		}
		if g.ExpiresAt != nil && (input.ExpiresAt == nil || input.ExpiresAt.After(*g.ExpiresAt)) {
			return invalidRequest("token expiry exceeds grant expiry")
		}
		var count int64
		if err := tx.Table("automation_tokens AS t").Joins("JOIN grants g ON g.id = t.grant_id").Where(validTokenSQL, now, now).Count(&count).Error; err != nil {
			return err
		}
		if count >= 100 {
			return access.ErrCapacity
		}
		row := AutomationToken{SessionID: id, Name: input.Name, GrantID: g.ID, GrantVersion: g.Version, TokenHash: digest(token), TokenCipher: &cipher, CreatedAt: now, LastSeenAt: now, StartsAt: input.StartsAt, ExpiresAt: input.ExpiresAt}
		if err := tx.Create(&row).Error; err != nil {
			return err
		}
		view = TokenView{SessionID: row.SessionID, Name: input.Name, GrantID: g.ID, GrantName: g.Name, CreatedAt: now, StartsAt: row.StartsAt, ExpiresAt: row.ExpiresAt, Active: row.StartsAt == nil, Scheduled: row.StartsAt != nil, Viewable: true, Editable: g.Purpose == "automation"}
		return operationrecord.RecordConfiguration(tx, scope.Actor(), operationrecord.ConfigurationChange{Action: "token_create", ResourceKind: "access_token", ResourceID: row.SessionID.String(), Name: input.Name, Source: "manual", Fields: []string{"created"}})
	})
	if err != nil {
		return TokenView{}, "", err
	}
	return view, token, nil
}

func (s *Service) ListTokens(ctx context.Context, scope access.Scope) ([]TokenView, error) {
	if err := scope.RequireOwner(ctx, protocol.GrantsManage); err != nil {
		return nil, err
	}
	items := []TokenView{}
	now := time.Now().UTC()
	err := s.db.WithContext(ctx).Table("automation_tokens AS t").
		Select(`t.session_id, t.name, t.grant_id, g.name AS grant_name, t.created_at, t.last_seen_at, t.starts_at, t.expires_at, t.revoked_at,
			(`+validTokenSQL+`) AS active, (t.token_cipher IS NOT NULL) AS viewable, (g.purpose = 'automation') AS editable`, now, now).
		Joins("JOIN grants g ON g.id=t.grant_id").Order("active DESC, t.created_at DESC").Limit(500).Scan(&items).Error
	for i := range items {
		if items[i].Active && items[i].StartsAt != nil && now.Before(*items[i].StartsAt) {
			items[i].Active = false
			items[i].Scheduled = true
		}
		if items[i].LastSeenAt != nil && !items[i].LastSeenAt.After(items[i].CreatedAt) {
			items[i].LastSeenAt = nil
		}
	}
	return items, err
}

func (s *Service) AuthenticateToken(ctx context.Context, raw string) (access.Scope, error) {
	if !strings.HasPrefix(raw, "ess_api_") || len(raw) != 51 {
		return access.Scope{}, access.ErrUnauthenticated
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	var scope access.Scope
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var token AutomationToken
		if err := tx.Where("token_hash = ?", digest(raw)).First(&token).Error; err != nil {
			return access.ErrUnauthenticated
		}
		session, _, err := s.sessionState(ctx, tx, token.SessionID.String())
		if err != nil {
			return err
		}
		scope, err = s.executionScope(session)
		if err != nil {
			return err
		}
		return tx.Model(&AutomationToken{}).Where("session_id = ?", session.ID).Update("last_seen_at", time.Now().UTC()).Error
	})
	return scope, err
}

func (s *Service) RevokeToken(ctx context.Context, scope access.Scope, id uuid.UUID) error {
	if err := scope.RequireOwner(ctx, protocol.GrantsManage); err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var token AutomationToken
		if err := tx.First(&token, "session_id = ?", id).Error; err != nil {
			return err
		}
		if token.RevokedAt != nil {
			return nil
		}
		// A revoked token has no further use, so its viewable copy goes with it.
		if err := tx.Model(&token).Updates(map[string]any{"revoked_at": time.Now().UTC(), "token_cipher": nil}).Error; err != nil {
			return err
		}
		return operationrecord.RecordConfiguration(tx, scope.Actor(), operationrecord.ConfigurationChange{Action: "token_revoke", ResourceKind: "access_token", ResourceID: id.String(), Name: token.Name, Source: "manual", Fields: []string{"revoked_at"}})
	})
	if err == nil {
		s.runtime.Invalidate("", id.String(), "", access.ErrRevoked)
	}
	return err
}

// newToken returns a token and its copy encrypted for the row it will belong to.
func (s *Service) newToken(id uuid.UUID) (string, string, error) {
	secret, err := randomSecret()
	if err != nil {
		return "", "", err
	}
	token := "ess_api_" + secret
	cipher, err := s.encryptor.EncryptSecret(token, tokenAAD(id))
	if err != nil {
		return "", "", err
	}
	return token, cipher, nil
}

func tokenAAD(id uuid.UUID) []byte { return crypto.SecretAAD("automation_tokens", id, "token_cipher") }

// RevealToken returns the current value of an unrevoked token to the owner.
// Every view is recorded before the value leaves the server: a stolen owner
// session could otherwise copy a token and use it unnoticed under its identity.
func (s *Service) RevealToken(ctx context.Context, scope access.Scope, id uuid.UUID) (string, error) {
	if err := scope.RequireOwner(ctx, protocol.GrantsManage); err != nil {
		return "", err
	}
	var value string
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var token AutomationToken
		if err := tx.First(&token, "session_id = ?", id).Error; err != nil {
			return err
		}
		if token.RevokedAt != nil {
			return access.ErrRevoked
		}
		if token.TokenCipher == nil {
			return ErrTokenNotStored
		}
		var err error
		if value, err = s.encryptor.DecryptSecret(*token.TokenCipher, tokenAAD(id)); err != nil {
			return err
		}
		return operationrecord.RecordConfiguration(tx, scope.Actor(), operationrecord.ConfigurationChange{Action: "token_reveal", ResourceKind: "access_token", ResourceID: id.String(), Name: token.Name, Source: "manual", Fields: []string{"token"}})
	})
	if err != nil {
		return "", err
	}
	return value, nil
}

// RotateToken replaces a usable token's value in place. Its ID, permissions,
// expiry and task history stay; the old value stops authenticating at once.
// Running work continues, so a leaked token should be revoked instead.
func (s *Service) RotateToken(ctx context.Context, scope access.Scope, id uuid.UUID) (string, error) {
	if err := scope.RequireOwner(ctx, protocol.GrantsManage); err != nil {
		return "", err
	}
	token, cipher, err := s.newToken(id)
	if err != nil {
		return "", err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var row AutomationToken
		if err := tx.First(&row, "session_id = ?", id).Error; err != nil {
			return err
		}
		// Rotation never revives a revoked, expired or superseded token.
		if _, _, err := s.sessionState(ctx, tx, id.String()); err != nil {
			return err
		}
		if err := tx.Model(&row).Updates(map[string]any{"token_hash": digest(token), "token_cipher": cipher}).Error; err != nil {
			return err
		}
		return operationrecord.RecordConfiguration(tx, scope.Actor(), operationrecord.ConfigurationChange{Action: "token_rotate", ResourceKind: "access_token", ResourceID: id.String(), Name: row.Name, Source: "manual", Fields: []string{"token"}})
	})
	if err != nil {
		return "", err
	}
	return token, nil
}
