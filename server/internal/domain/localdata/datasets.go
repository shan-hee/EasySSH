package localdata

import (
	"bufio"
	"compress/gzip"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/easyssh/server/internal/domain/server"
	"github.com/easyssh/server/internal/pkg/geoip"
	"gorm.io/gorm"
)

const (
	geoipFileName      = "geoip-city.mmdb"
	worldAtlasFileName = "world-atlas.json"

	// Default zero-config open-source data URLs. Both can be overridden per
	// dataset from system settings (for example to point at an internal mirror).
	defaultGeoIPURLTemplate = "https://download.db-ip.com/free/dbip-city-lite-%s.mmdb.gz"
	defaultWorldAtlasURL    = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_110m_admin_0_countries.geojson"

	maxGeoIPDownloadBytes      = 150 << 20 // 150 MiB
	maxWorldAtlasDownloadBytes = 32 << 20  // 32 MiB
)

// GeoIPFilePath returns the on-disk path of the locally synced GeoIP MMDB file.
func GeoIPFilePath(baseDataDir string) string {
	return filepath.Join(baseDataDir, "local-data", geoipFileName)
}

// WorldAtlasFilePath returns the on-disk path of the locally synced world atlas JSON file.
func WorldAtlasFilePath(baseDataDir string) string {
	return filepath.Join(baseDataDir, "local-data", worldAtlasFileName)
}

// ReadWorldAtlas returns the locally synced compact world atlas JSON bytes and
// a strong ETag if present on disk. Returns os.ErrNotExist when not yet synced.
func (s *Service) ReadWorldAtlas() ([]byte, string, error) {
	path := filepath.Join(s.dir, worldAtlasFileName)
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, "", err
	}
	s.mu.Lock()
	etag := s.state[DatasetWorldAtlas].SHA256
	s.mu.Unlock()
	if etag == "" {
		_, sum, err := hashFile(path)
		if err == nil {
			etag = sum
		}
	}
	return data, etag, nil
}

// DefaultDatasets constructs the initial built-in pluggable dataset specs.
func DefaultDatasets(geo *geoip.Client, db *gorm.DB) []DatasetSpec {
	return []DatasetSpec{
		GeoIPDataset(geo),
		ServerLocationsDataset(geo, db),
		WorldAtlasDataset(),
	}
}

// GeoIPDataset downloads and validates an MMDB (or .mmdb.gz) offline GeoIP
// database, atomically swaps it on disk, and hot-reloads geoip.Client.
func GeoIPDataset(geo *geoip.Client) DatasetSpec {
	return DatasetSpec{
		ID:                DatasetGeoIP,
		DefaultAutoUpdate: false,
		DefaultSchedule:   ScheduleMonthly,
		DefaultSourceURL:  fmt.Sprintf(defaultGeoIPURLTemplate, time.Now().UTC().Format("2006-01")),
		SupportsCustomURL: true,
		Filename:          geoipFileName,
		Inspect: func(dataDir string) LocalFileStats {
			path := filepath.Join(dataDir, geoipFileName)
			fi, err := os.Stat(path)
			if err != nil || fi.IsDir() {
				return LocalFileStats{}
			}
			stats := LocalFileStats{Exists: true, SizeBytes: fi.Size()}
			if info, err := geoip.ValidateMMDB(path); err == nil {
				stats.Version = formatMMDBVersion(info)
			}
			return stats
		},
		Sync: func(ctx context.Context, req SyncRequest) (SyncOutcome, error) {
			candidates := []string{strings.TrimSpace(req.SourceURL)}
			// When using the monthly DB-IP template, automatically fall back to
			// last month's archive if this month's build is not published yet.
			if strings.Contains(candidates[0], "download.db-ip.com/free/dbip-city-lite-") {
				now := time.Now().UTC()
				current := fmt.Sprintf(defaultGeoIPURLTemplate, now.Format("2006-01"))
				prev := fmt.Sprintf(defaultGeoIPURLTemplate, now.AddDate(0, -1, 0).Format("2006-01"))
				if candidates[0] == current || candidates[0] == "" {
					candidates = []string{current, prev}
				}
			}
			var lastErr error
			dest := filepath.Join(req.DataDir, geoipFileName)
			for _, candidate := range candidates {
				if candidate == "" {
					continue
				}
				outcome, err := downloadAndInstallMMDB(ctx, req.HTTPClient, candidate, dest, geo)
				if err == nil {
					return outcome, nil
				}
				lastErr = err
			}
			if lastErr == nil {
				lastErr = fmt.Errorf("missing GeoIP source URL")
			}
			return SyncOutcome{}, lastErr
		},
	}
}

func downloadAndInstallMMDB(ctx context.Context, client *http.Client, sourceURL, dest string, geo *geoip.Client) (SyncOutcome, error) {
	if err := validateSourceURL(sourceURL); err != nil {
		return SyncOutcome{}, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, sourceURL, nil)
	if err != nil {
		return SyncOutcome{}, err
	}
	req.Header.Set("User-Agent", "EasySSH-LocalDataSync/1.0")
	resp, err := client.Do(req)
	if err != nil {
		return SyncOutcome{}, fmt.Errorf("download GeoIP database: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return SyncOutcome{}, fmt.Errorf("GeoIP source returned HTTP %d", resp.StatusCode)
	}

	tmp, err := os.CreateTemp(filepath.Dir(dest), geoipFileName+".*.tmp")
	if err != nil {
		return SyncOutcome{}, err
	}
	tmpPath := tmp.Name()
	cleanup := true
	defer func() {
		if cleanup {
			_ = os.Remove(tmpPath)
		}
	}()

	br := bufio.NewReader(io.LimitReader(resp.Body, maxGeoIPDownloadBytes+1))
	header, _ := br.Peek(2)
	var src io.Reader = br
	var gz *gzip.Reader
	if len(header) == 2 && header[0] == 0x1f && header[1] == 0x8b {
		gz, err = gzip.NewReader(br)
		if err != nil {
			_ = tmp.Close()
			return SyncOutcome{}, fmt.Errorf("open gzip GeoIP stream: %w", err)
		}
		defer gz.Close()
		src = io.LimitReader(gz, maxGeoIPDownloadBytes+1)
	}

	written, err := io.Copy(tmp, src)
	if err != nil {
		_ = tmp.Close()
		return SyncOutcome{}, fmt.Errorf("write GeoIP temp file: %w", err)
	}
	if written > maxGeoIPDownloadBytes {
		_ = tmp.Close()
		return SyncOutcome{}, fmt.Errorf("GeoIP database exceeds maximum size limit (%d MiB)", maxGeoIPDownloadBytes>>20)
	}
	if err := tmp.Sync(); err != nil {
		_ = tmp.Close()
		return SyncOutcome{}, err
	}
	if err := tmp.Close(); err != nil {
		return SyncOutcome{}, err
	}

	info, err := geoip.ValidateMMDB(tmpPath)
	if err != nil {
		return SyncOutcome{}, err
	}
	if err := os.Rename(tmpPath, dest); err != nil {
		return SyncOutcome{}, fmt.Errorf("replace GeoIP database: %w", err)
	}
	cleanup = false

	if geo != nil {
		if _, err := geo.LoadMMDB(dest); err != nil {
			return SyncOutcome{}, fmt.Errorf("reload GeoIP database: %w", err)
		}
	}
	size, sum, err := hashFile(dest)
	if err != nil {
		return SyncOutcome{}, err
	}
	return SyncOutcome{
		Version:   formatMMDBVersion(info),
		SizeBytes: size,
		SHA256:    sum,
	}, nil
}

func formatMMDBVersion(info geoip.MMDBInfo) string {
	dbType := strings.TrimSpace(info.DatabaseType)
	if !info.BuildTime.IsZero() && info.BuildTime.Year() > 1970 {
		date := info.BuildTime.UTC().Format("2006-01-02")
		if dbType != "" {
			return fmt.Sprintf("%s (%s)", dbType, date)
		}
		return date
	}
	return dbType
}

// WorldAtlasDataset syncs vector country boundary data (either standard
// Natural Earth GeoJSON or already-quantized compact EasySSH world data) into
// {dataDir}/local-data/world-atlas.json for frontend globe consumption.
func WorldAtlasDataset() DatasetSpec {
	return DatasetSpec{
		ID:                DatasetWorldAtlas,
		DefaultAutoUpdate: false,
		DefaultSchedule:   ScheduleMonthly,
		DefaultSourceURL:  defaultWorldAtlasURL,
		SupportsCustomURL: true,
		Filename:          worldAtlasFileName,
		Inspect: func(dataDir string) LocalFileStats {
			path := filepath.Join(dataDir, worldAtlasFileName)
			fi, err := os.Stat(path)
			if err != nil || fi.IsDir() {
				return LocalFileStats{}
			}
			return LocalFileStats{Exists: true, SizeBytes: fi.Size()}
		},
		Sync: func(ctx context.Context, req SyncRequest) (SyncOutcome, error) {
			sourceURL := strings.TrimSpace(req.SourceURL)
			if err := validateSourceURL(sourceURL); err != nil {
				return SyncOutcome{}, err
			}
			httpReq, err := http.NewRequestWithContext(ctx, http.MethodGet, sourceURL, nil)
			if err != nil {
				return SyncOutcome{}, err
			}
			httpReq.Header.Set("User-Agent", "EasySSH-LocalDataSync/1.0")
			resp, err := req.HTTPClient.Do(httpReq)
			if err != nil {
				return SyncOutcome{}, fmt.Errorf("download world atlas: %w", err)
			}
			defer resp.Body.Close()
			if resp.StatusCode != http.StatusOK {
				return SyncOutcome{}, fmt.Errorf("world atlas source returned HTTP %d", resp.StatusCode)
			}
			raw, err := io.ReadAll(io.LimitReader(resp.Body, maxWorldAtlasDownloadBytes+1))
			if err != nil {
				return SyncOutcome{}, fmt.Errorf("read world atlas response: %w", err)
			}
			if len(raw) > maxWorldAtlasDownloadBytes {
				return SyncOutcome{}, fmt.Errorf("world atlas exceeds maximum size limit (%d MiB)", maxWorldAtlasDownloadBytes>>20)
			}

			entries, err := parseWorldAtlas(raw)
			if err != nil {
				return SyncOutcome{}, err
			}
			if len(entries) < 50 {
				return SyncOutcome{}, fmt.Errorf("world atlas contains too few regions (%d)", len(entries))
			}
			encoded, err := json.Marshal(entries)
			if err != nil {
				return SyncOutcome{}, fmt.Errorf("encode compact world atlas: %w", err)
			}
			dest := filepath.Join(req.DataDir, worldAtlasFileName)
			if err := writeFileAtomic(dest, encoded); err != nil {
				return SyncOutcome{}, fmt.Errorf("save world atlas: %w", err)
			}
			size, sum, err := hashFile(dest)
			if err != nil {
				return SyncOutcome{}, err
			}
			return SyncOutcome{
				Version:      fmt.Sprintf("%d regions · %s", len(entries), time.Now().UTC().Format("2006-01-02")),
				SizeBytes:    size,
				SHA256:       sum,
				ItemsUpdated: len(entries),
			}, nil
		},
	}
}

// compactWorldEntry matches dashboard-world-data.ts: [name, iso2, iso3, rings[]]
// where each ring is a flat list of quantized 1/20-degree [lon*20, lat*20, ...].
type compactWorldEntry [4]any

func parseWorldAtlas(raw []byte) ([]compactWorldEntry, error) {
	trimmed := strings.TrimSpace(string(raw))
	if trimmed == "" {
		return nil, fmt.Errorf("empty world atlas payload")
	}
	// Accept already-quantized compact format directly.
	if strings.HasPrefix(trimmed, "[") {
		var compact []compactWorldEntry
		if err := json.Unmarshal(raw, &compact); err != nil {
			return nil, fmt.Errorf("invalid compact world atlas JSON: %w", err)
		}
		return compact, nil
	}

	var fc struct {
		Type     string `json:"type"`
		Features []struct {
			Properties map[string]any `json:"properties"`
			Geometry   struct {
				Type        string          `json:"type"`
				Coordinates json.RawMessage `json:"coordinates"`
			} `json:"geometry"`
		} `json:"features"`
	}
	if err := json.Unmarshal(raw, &fc); err != nil {
		return nil, fmt.Errorf("invalid GeoJSON world atlas: %w", err)
	}
	if fc.Type != "FeatureCollection" || len(fc.Features) == 0 {
		return nil, fmt.Errorf("world atlas is not a valid GeoJSON FeatureCollection")
	}

	entries := make([]compactWorldEntry, 0, len(fc.Features))
	for _, f := range fc.Features {
		name := firstStringProp(f.Properties, "ADMIN", "NAME", "name")
		if name == "" {
			continue
		}
		iso2 := normalizeISOCode(firstStringProp(f.Properties, "ISO_A2_EH", "ISO_A2", "iso2", "WB_A2"))
		iso3 := normalizeISOCode(firstStringProp(f.Properties, "ISO_A3_EH", "ISO_A3", "ADM0_A3", "iso3"))
		rings, err := extractQuantizedRings(f.Geometry.Type, f.Geometry.Coordinates)
		if err != nil || len(rings) == 0 {
			continue
		}
		entries = append(entries, compactWorldEntry{name, iso2, iso3, rings})
	}
	return entries, nil
}

func firstStringProp(props map[string]any, keys ...string) string {
	for _, key := range keys {
		if raw, ok := props[key]; ok {
			if s, ok := raw.(string); ok {
				s = strings.TrimSpace(s)
				if s != "" && s != "-99" {
					return s
				}
			}
		}
	}
	return ""
}

func normalizeISOCode(code string) string {
	code = strings.ToUpper(strings.TrimSpace(code))
	if code == "" || code == "-99" {
		return ""
	}
	return code
}

func extractQuantizedRings(geomType string, raw json.RawMessage) ([][]int, error) {
	switch geomType {
	case "Polygon":
		var poly [][][]float64
		if err := json.Unmarshal(raw, &poly); err != nil {
			return nil, err
		}
		return quantizePolygons([][][][]float64{poly}), nil
	case "MultiPolygon":
		var multi [][][][]float64
		if err := json.Unmarshal(raw, &multi); err != nil {
			return nil, err
		}
		return quantizePolygons(multi), nil
	default:
		return nil, nil
	}
}

func quantizePolygons(polys [][][][]float64) [][]int {
	var rings [][]int
	for _, poly := range polys {
		if len(poly) == 0 || len(poly[0]) < 3 {
			continue
		}
		outer := poly[0]
		flat := make([]int, 0, len(outer)*2)
		for _, pt := range outer {
			if len(pt) < 2 {
				continue
			}
			lon := int(math.Round(pt[0] * 20))
			lat := int(math.Round(pt[1] * 20))
			if n := len(flat); n >= 2 && flat[n-2] == lon && flat[n-1] == lat {
				continue
			}
			flat = append(flat, lon, lat)
		}
		if len(flat) >= 6 {
			rings = append(rings, flat)
		}
	}
	return rings
}

// ServerLocationsDataset re-resolves stored geolocation metadata (country,
// country_code, region, city) for every non-deleted server using the current
// geoip.Client (preferring the local MMDB when synced).
func ServerLocationsDataset(geo *geoip.Client, db *gorm.DB) DatasetSpec {
	return DatasetSpec{
		ID:                DatasetServerLocations,
		DefaultAutoUpdate: false,
		DefaultSchedule:   ScheduleWeekly,
		SupportsCustomURL: false,
		Sync: func(ctx context.Context, _ SyncRequest) (SyncOutcome, error) {
			if db == nil {
				return SyncOutcome{}, fmt.Errorf("database is not configured")
			}
			if geo == nil {
				return SyncOutcome{}, fmt.Errorf("geoip client is not configured")
			}
			var servers []server.Server
			if err := db.WithContext(ctx).
				Select("id", "host", "country", "country_code", "region", "city").
				Find(&servers).Error; err != nil {
				return SyncOutcome{}, fmt.Errorf("list servers: %w", err)
			}
			updated := 0
			resolved := 0
			for _, srv := range servers {
				if err := ctx.Err(); err != nil {
					return SyncOutcome{}, err
				}
				loc, err := geo.Lookup(ctx, srv.Host)
				if err != nil || loc == nil {
					continue
				}
				resolved++
				if srv.Country == loc.Country &&
					srv.CountryCode == loc.CountryCode &&
					srv.Region == loc.Region &&
					srv.City == loc.City {
					continue
				}
				if err := db.WithContext(ctx).
					Model(&server.Server{}).
					Where("id = ?", srv.ID).
					Updates(map[string]any{
						"country":      loc.Country,
						"country_code": loc.CountryCode,
						"region":       loc.Region,
						"city":         loc.City,
					}).Error; err != nil {
					return SyncOutcome{}, fmt.Errorf("update server %s location: %w", srv.ID, err)
				}
				updated++
			}
			source := "online"
			if geo.HasLocalDB() {
				source = "local-mmdb"
			}
			return SyncOutcome{
				Version:      fmt.Sprintf("%d/%d (%s)", resolved, len(servers), source),
				ItemsUpdated: updated,
			}, nil
		},
	}
}
