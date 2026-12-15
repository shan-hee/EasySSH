package app

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"time"

	sharedaiconfig "github.com/easyssh/shared/aiconfig"
	"github.com/easyssh/shared/aiprovider"
	"github.com/easyssh/shared/protocol"
)

type desktopAIConfigRecord struct {
	Stored   bool
	Enabled  bool
	Provider string
	Endpoint string
	APIKey   string
	Models   []string
}

func (c desktopAIConfigRecord) input() protocol.AIConfigInput {
	key := c.APIKey
	return protocol.AIConfigInput{Enabled: c.Enabled, Provider: c.Provider, Endpoint: c.Endpoint, APIKey: &key, Models: append([]string{}, c.Models...)}
}

func (s *DesktopAIService) GetAIConfig() (protocol.AIRuntimeConfig, error) {
	config, err := s.loadConfig()
	if err != nil {
		return protocol.AIRuntimeConfig{}, err
	}

	models := config.Models
	configured := config.Enabled && strings.TrimSpace(config.APIKey) != "" && len(models) > 0
	status := protocol.AIRuntimeConfig{
		Configured: configured,
		Provider:   sharedaiconfig.NormalizeProvider(config.Provider),
		Models:     models,
		HasKey:     strings.TrimSpace(config.APIKey) != "",
	}
	if len(models) > 0 {
		status.Model = models[0]
	}
	if !configured {
		status.Message = "AI is not configured"
	}
	return status, nil
}

func (s *DesktopAIService) GetOwnerAIConfig() (protocol.OwnerAIConfig, error) {
	config, err := s.loadConfig()
	if err != nil {
		return protocol.OwnerAIConfig{}, err
	}
	return sharedaiconfig.Public(config.input()), nil
}

func (s *DesktopAIService) SaveOwnerAIConfig(input protocol.AIConfigInput) (protocol.OwnerAIConfig, error) {
	desktopAISyncMu.RLock()
	defer desktopAISyncMu.RUnlock()
	database, err := s.database()
	if err != nil {
		return protocol.OwnerAIConfig{}, err
	}
	configID, err := s.configSpace("")
	if err != nil {
		return protocol.OwnerAIConfig{}, err
	}
	tx, err := database.Begin()
	if err != nil {
		return protocol.OwnerAIConfig{}, err
	}
	defer tx.Rollback()
	current, err := loadDesktopAIConfig(tx, configID)
	if err != nil {
		return protocol.OwnerAIConfig{}, err
	}
	input, err = sharedaiconfig.NormalizeInput(input, current.input())
	if err != nil {
		return protocol.OwnerAIConfig{}, err
	}
	fields := []string{}
	for _, f := range []struct {
		name    string
		changed bool
	}{
		{"enabled", current.Enabled != input.Enabled}, {"provider", current.Provider != input.Provider},
		{"endpoint", current.Endpoint != input.Endpoint}, {"api_key", current.APIKey != *input.APIKey},
		{"models", !slices.Equal(current.Models, input.Models)},
	} {
		if f.changed {
			fields = append(fields, f.name)
		}
	}
	if len(fields) == 0 && current.Stored {
		return sharedaiconfig.Public(input), tx.Commit()
	}
	encrypted, err := encryptDesktopCredential(*input.APIKey, "desktop_ai_config", configID, "api_key")
	if err != nil {
		return protocol.OwnerAIConfig{}, err
	}
	models, err := json.Marshal(input.Models)
	if err != nil {
		return protocol.OwnerAIConfig{}, err
	}
	now := time.Now().UTC().Format(desktopAITimeLayout)
	_, err = tx.Exec(`INSERT INTO desktop_ai_config(id,enabled,provider,endpoint,api_key,models,updated_at) VALUES(?,?,?,?,?,?,?)
 ON CONFLICT(id) DO UPDATE SET enabled=excluded.enabled,provider=excluded.provider,endpoint=excluded.endpoint,api_key=excluded.api_key,models=excluded.models,updated_at=excluded.updated_at`, configID, boolToInt(input.Enabled), input.Provider, input.Endpoint, encrypted, string(models), now)
	if err != nil {
		return protocol.OwnerAIConfig{}, err
	}
	if len(fields) > 0 {
		if err = recordDesktopConfiguration(tx, "ai_config_updated", "ai_config", configID, "AI 配置", "manual", fields, nil); err != nil {
			return protocol.OwnerAIConfig{}, err
		}
	}
	return sharedaiconfig.Public(input), tx.Commit()
}

func (s *DesktopAIService) ResetOwnerAIConfig() error {
	empty := ""
	_, err := s.SaveOwnerAIConfig(protocol.AIConfigInput{Provider: "openai", APIKey: &empty, Models: []string{}})
	return err
}

func (s *DesktopAIService) ProbeAIModels(input protocol.AIModelsProbeInput) (protocol.AIModelsProbeResult, error) {
	current, err := s.loadConfig()
	if err != nil {
		return protocol.AIModelsProbeResult{}, err
	}
	input, err = sharedaiconfig.ResolveProbe(input, current.input())
	if err != nil {
		return protocol.AIModelsProbeResult{}, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	models, err := aiprovider.NewFactory().ListModels(ctx, aiprovider.Config{Provider: input.Provider, APIKey: *input.APIKey, Endpoint: input.Endpoint})
	if err != nil {
		return protocol.AIModelsProbeResult{}, errors.New("unable to retrieve models from the AI provider")
	}
	if models == nil {
		models = []string{}
	}
	return protocol.AIModelsProbeResult{Available: true, Models: models}, nil
}

func (s *DesktopAIService) loadConfig() (desktopAIConfigRecord, error) {
	id, err := s.configSpace("")
	if err != nil {
		return desktopAIConfigRecord{}, err
	}
	return s.loadSpaceConfig(id)
}

func (s *DesktopAIService) loadSpaceConfig(id string) (desktopAIConfigRecord, error) {
	database, err := s.database()
	if err != nil {
		return desktopAIConfigRecord{}, err
	}
	return loadDesktopAIConfig(database, id)
}

func loadDesktopAIConfig(database interface{ QueryRow(string, ...any) *sql.Row }, id string) (desktopAIConfigRecord, error) {
	var record desktopAIConfigRecord
	var enabled int
	var models string
	err := database.QueryRow(`SELECT enabled,provider,endpoint,api_key,models FROM desktop_ai_config WHERE id=?`, id).Scan(&enabled, &record.Provider, &record.Endpoint, &record.APIKey, &models)
	if errors.Is(err, sql.ErrNoRows) {
		return desktopAIConfigRecord{Provider: "openai", Models: []string{}}, nil
	}
	if err != nil {
		return desktopAIConfigRecord{}, err
	}
	if err := json.Unmarshal([]byte(models), &record.Models); err != nil {
		return desktopAIConfigRecord{}, err
	}
	record.APIKey, err = decryptDesktopCredential(record.APIKey, "desktop_ai_config", id, "api_key")
	if err != nil {
		return desktopAIConfigRecord{}, err
	}
	record.Enabled = enabled == 1
	record.Stored = true
	return record, nil
}
