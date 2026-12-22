package dashboard

import (
	"context"
	"fmt"
	"github.com/easyssh/shared/protocol"
	"net/netip"
	"sort"
	"strings"

	"database/sql"
	"github.com/easyssh/server/internal/access"
	"github.com/easyssh/server/internal/domain/operationrecord"
	"github.com/easyssh/server/internal/pkg/geoip"
	"github.com/google/uuid"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// A stored server.status is the last connection outcome, not current presence.
const connectedServerPredicate = `EXISTS (
 SELECT 1 FROM operation_records AS connections
 WHERE connections.server_id = servers.id AND connections.type = 'connection'
 AND connections.status = 'running' AND connections.established_at IS NOT NULL
 AND connections.finished_at IS NULL AND connections.deleted_at IS NULL
)`

type Repository interface {
	Overview(context.Context, string) (*Overview, error)
	SetFavorite(context.Context, uuid.UUID, bool) error
	SetDeployment(context.Context, *uuid.UUID) error
	SetDeploymentLocation(context.Context, string, *float64, *float64, string) error
}

type repository struct {
	db  *gorm.DB
	geo *geoip.Client
}

func optionalString(value string) *string {
	if value == "" {
		return nil
	}
	return &value
}

func NewRepository(db *gorm.DB, geoClients ...*geoip.Client) Repository {
	var geo *geoip.Client
	if len(geoClients) > 0 {
		geo = geoClients[0]
	}
	return &repository{db: db, geo: geo}
}

func (r *repository) CountActiveSessions(ctx context.Context) (int64, error) {
	query := r.db.WithContext(ctx).
		Table("operation_records").
		Where("type = ? AND status = ? AND established_at IS NOT NULL AND finished_at IS NULL AND deleted_at IS NULL", "connection", "running")

	var count int64
	err := query.Count(&count).Error
	return count, err
}

func (r *repository) GetServerDistribution(ctx context.Context) ([]protocol.DashboardRegionCount, error) {
	var results []struct {
		protocol.DashboardRegionServer
		Country     string
		CountryCode string
		GroupName   string
	}

	query := r.db.WithContext(ctx).
		Table("servers").
		Joins("LEFT JOIN server_groups sg ON sg.id = servers.group_id").
		Select("servers.id, servers.name, host, port, username, country, country_code, favorite, os, last_connected, jump_server_id, sg.name AS group_name, " + connectedServerPredicate + " AS connected").
		Where("servers.deleted_at IS NULL").
		Order("servers.sort_order ASC, servers.name ASC, servers.id ASC")

	if err := query.Scan(&results).Error; err != nil {
		return nil, err
	}

	distribution := make([]protocol.DashboardRegionCount, 0, len(results))
	regionIndices := make(map[string]int)
	for _, row := range results {
		code := strings.ToUpper(strings.TrimSpace(row.CountryCode))
		if code == "" && isPrivateHost(row.Host) {
			code = "LAN"
		}
		row.Group = row.GroupName
		index, exists := regionIndices[code]
		if !exists {
			name := row.Country
			if name == "" {
				name = code
			}
			index = len(distribution)
			regionIndices[code] = index
			distribution = append(distribution, protocol.DashboardRegionCount{Region: name, CountryCode: code})
		}
		region := &distribution[index]
		region.Servers = append(region.Servers, row.DashboardRegionServer)
		region.Count = len(region.Servers)
	}
	sort.Slice(distribution, func(i, j int) bool {
		if distribution[i].Count == distribution[j].Count {
			return distribution[i].CountryCode < distribution[j].CountryCode
		}
		return distribution[i].Count > distribution[j].Count
	})
	return distribution, nil
}

func isPrivateHost(host string) bool {
	host = strings.TrimSpace(strings.Trim(host, "[]"))
	if strings.EqualFold(host, "localhost") {
		return true
	}
	addr, err := netip.ParseAddr(host)
	return err == nil && (addr.IsPrivate() || addr.IsLoopback() || addr.IsLinkLocalUnicast())
}

func (r *repository) CountServers(ctx context.Context) (int64, int64, error) {
	base := r.db.WithContext(ctx).Table("servers").Where("deleted_at IS NULL")

	var total int64
	if err := base.Session(&gorm.Session{}).Count(&total).Error; err != nil {
		return 0, 0, err
	}

	var connected int64
	if err := base.Session(&gorm.Session{}).Where(connectedServerPredicate).Count(&connected).Error; err != nil {
		return 0, 0, err
	}

	return total, connected, nil
}

func (r *repository) Overview(ctx context.Context, timezone string) (*Overview, error) {
	if err := access.Current(ctx).RequireOwner(ctx, protocol.ActivityRead); err != nil {
		return nil, err
	}
	opts := &sql.TxOptions{Isolation: sql.LevelRepeatableRead, ReadOnly: true}
	if r.db.Dialector.Name() == "sqlite" {
		opts = &sql.TxOptions{}
	}
	var out Overview
	err := r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		// The activity request anchors the snapshot; resource counts use the same tx.
		// Reusing the activity aggregation keeps today's count identical to the
		// activity page; only one record is paged since none are returned.
		activity, err := operationrecord.NewRepository(tx, nil).Overview(ctx, operationrecord.OverviewRequest{Timezone: timezone, Range: "today", PageSize: 1})
		if err != nil {
			return err
		}
		out.Stats.TodayExecutions = activity.Volume.Executions
		snapshot := &repository{db: tx}
		out.Stats.TotalServers, out.Stats.ConnectedServers, err = snapshot.CountServers(ctx)
		if err != nil {
			return err
		}
		out.Stats.ActiveSessions, err = snapshot.CountActiveSessions(ctx)
		if err != nil {
			return err
		}
		out.Distribution, err = snapshot.GetServerDistribution(ctx)
		if err != nil {
			return err
		}
		var owner struct {
			DeploymentServerID     *uuid.UUID
			DeploymentLocationMode string
			DeploymentLatitude     *float64
			DeploymentLongitude    *float64
			DeploymentCountryCode  string
			DeploymentRegion       string
			DeploymentCity         string
		}
		if err := tx.Table("owners").Select("deployment_server_id, deployment_location_mode, deployment_latitude, deployment_longitude, deployment_country_code, deployment_region, deployment_city").
			Where("id = ?", access.Current(ctx).Actor().ID).Scan(&owner).Error; err != nil {
			return err
		}
		// A deleted host cannot remain a visible route origin.
		if owner.DeploymentServerID != nil {
			// SQLite and MySQL return UUID columns as strings. Scanning directly
			// into uuid.UUID ([16]byte) makes database/sql treat each character as
			// a byte and fails with "converting ... string to a uint8". A string
			// scan is portable across SQLite, PostgreSQL and MySQL.
			var serverID string
			if err := tx.Table("servers").Where("id = ? AND deleted_at IS NULL", *owner.DeploymentServerID).Select("id").Scan(&serverID).Error; err != nil {
				return err
			}
			if serverID != "" {
				out.DeploymentServerID = serverID
			}
		}
		location := &protocol.DashboardDeploymentLocation{
			Mode:        protocol.DashboardDeploymentLocationMode(owner.DeploymentLocationMode),
			CountryCode: optionalString(owner.DeploymentCountryCode),
			Region:      optionalString(owner.DeploymentRegion),
			City:        optionalString(owner.DeploymentCity),
		}
		if location.Mode == "" {
			location.Mode = "auto"
		}
		if location.Mode == "manual" && owner.DeploymentLatitude != nil && owner.DeploymentLongitude != nil {
			location.Latitude = owner.DeploymentLatitude
			location.Longitude = owner.DeploymentLongitude
		} else if location.Mode == "auto" && r.geo != nil {
			if detected, detectErr := r.geo.PublicLocation(ctx); detectErr == nil {
				location.CountryCode = optionalString(detected.CountryCode)
				location.Region = optionalString(detected.Region)
				location.City = optionalString(detected.City)
				location.Latitude = &detected.Latitude
				location.Longitude = &detected.Longitude
			}
		}
		out.DeploymentLocation = location
		return nil
	}, opts)
	return &out, err
}

// Lock the live host before a preference write. An unchanged update can report
// zero affected rows on MySQL, so existence is checked separately.
func (r *repository) SetFavorite(ctx context.Context, id uuid.UUID, favorite bool) error {
	return r.withHost(ctx, &id, func(tx *gorm.DB) error {
		return tx.Table("servers").Where("id = ?", id).UpdateColumn("favorite", favorite).Error
	})
}

func (r *repository) SetDeployment(ctx context.Context, id *uuid.UUID) error {
	return r.withHost(ctx, id, func(tx *gorm.DB) error {
		return tx.Table("owners").Where("id = ?", access.Current(ctx).Actor().ID).UpdateColumn("deployment_server_id", id).Error
	})
}

func (r *repository) SetDeploymentLocation(ctx context.Context, mode string, latitude, longitude *float64, countryCode string) error {
	if err := access.Current(ctx).RequireOwner(ctx, protocol.OwnerManage); err != nil {
		return err
	}
	if mode != "auto" && mode != "manual" {
		return fmt.Errorf("invalid deployment location mode")
	}
	if mode == "manual" {
		if latitude == nil || longitude == nil || *latitude < -90 || *latitude > 90 || *longitude < -180 || *longitude > 180 {
			return fmt.Errorf("invalid deployment coordinates")
		}
		countryCode = strings.ToUpper(strings.TrimSpace(countryCode))
		if countryCode != "" && (len(countryCode) != 2 || countryCode[0] < 'A' || countryCode[0] > 'Z' || countryCode[1] < 'A' || countryCode[1] > 'Z') {
			return fmt.Errorf("invalid deployment country code")
		}
	} else {
		latitude = nil
		longitude = nil
		countryCode = ""
	}
	return r.db.WithContext(ctx).Table("owners").Where("id = ?", access.Current(ctx).Actor().ID).Updates(map[string]any{
		"deployment_location_mode": mode,
		"deployment_latitude":      latitude,
		"deployment_longitude":     longitude,
		"deployment_country_code":  countryCode,
		"deployment_region":        "",
		"deployment_city":          "",
	}).Error
}

func (r *repository) withHost(ctx context.Context, id *uuid.UUID, write func(*gorm.DB) error) error {
	if err := access.Current(ctx).RequireOwner(ctx, protocol.OwnerManage); err != nil {
		return err
	}
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if id != nil {
			var found struct{ ID uuid.UUID }
			if err := tx.Table("servers").Select("id").Clauses(clause.Locking{Strength: "UPDATE"}).
				Where("id = ? AND deleted_at IS NULL", *id).Take(&found).Error; err != nil {
				return err
			}
		}
		return write(tx)
	})
}
